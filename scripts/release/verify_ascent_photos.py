"""在 D1 升級前查核攀登照片桶。預設唯讀，需要 Python 3.11 以上。"""

import argparse
import json
import os
import re
import sys
import tomllib
from http.client import HTTPException, HTTPSConnection
from pathlib import Path

CONFIG = Path(__file__).resolve().parents[2] / "backend/wrangler.toml"
PREVIEW_PHOTOS = "nobodyclimb-ascent-photos-preview"
PREVIEW_STORAGE = "nobodyclimb-storage-preview"


class CheckFailed(Exception):
    pass


class PreviewBucketNotFound(CheckFailed):
    pass


def configured_bucket(source, environment):
    config = tomllib.loads(source.decode())
    target = config["env"][environment]
    account = target.get("account_id", config.get("account_id"))
    if not isinstance(account, str) or not re.fullmatch("[a-f0-9]{32}", account):
        raise CheckFailed("請核對部署帳號")
    expected = f"nobodyclimb-ascent-photos-{environment}"
    buckets = target.get("r2_buckets", [])
    names = [b.get("bucket_name") for b in buckets if b.get("binding") == "ASCENT_PHOTOS"]
    if names != [expected]:
        raise CheckFailed("ASCENT_PHOTOS 未指向指定環境的獨立桶")
    used = sum(
        expected in (b.get("bucket_name"), b.get("preview_bucket_name"))
        for section in [config, *config["env"].values()]
        for b in section.get("r2_buckets", [])
    )
    if used != 1:
        raise CheckFailed("照片桶與其他環境或綁定共用")
    return account, expected


def request(account, name, suffix):
    return _buckets(account, f"/{name}{suffix}")


def _buckets(account, path, *, create_preview=False):
    token = os.environ.get("CLOUDFLARE_API_TOKEN")
    if not token:
        raise CheckFailed("缺少 CLOUDFLARE_API_TOKEN")
    # 固定主機，不轉址，不輸出回應內容或授權資訊。建立時只允許固定的預覽桶。
    client = HTTPSConnection("api.cloudflare.com", timeout=15)
    base = f"/client/v4/accounts/{account}/r2/buckets"
    headers = {"Authorization": f"Bearer {token}"}
    try:
        if create_preview:
            if path:
                raise CheckFailed("不可變更既有桶")
            headers["Content-Type"] = "application/json"
            client.request("POST", base, body=json.dumps({"name": PREVIEW_PHOTOS}), headers=headers)
        else:
            client.request("GET", base + path, headers=headers)
        response = client.getresponse()
        if response.status == 404 and path == f"/{PREVIEW_PHOTOS}":
            raise PreviewBucketNotFound("預覽照片桶回傳 HTTP 404，請核對桶與權限")
        if response.status != 200:
            raise CheckFailed(f"R2 {path or '建立照片桶'} 回傳 HTTP {response.status}，請核對桶與權限")
        body = json.loads(response.read())
        if not isinstance(body, dict) or body.get("success") is not True or not isinstance(body.get("result"), dict):
            raise CheckFailed("無法驗證 R2 回應")
        return body["result"]
    finally:
        client.close()


def check(source, environment, read=request):
    account, name = configured_bucket(source, environment)
    if read(account, name, "").get("name") != name:
        raise CheckFailed("查無對應的照片桶")
    if read(account, name, "/domains/managed").get("enabled") is not False:
        raise CheckFailed("無法確認 r2.dev 已停用")
    domains = read(account, name, "/domains/custom").get("domains")
    if not isinstance(domains, list) or any(
        not isinstance(domain, dict) or domain.get("enabled") is not False for domain in domains
    ):
        raise CheckFailed("照片桶存在公開或無法驗證的自訂網域")


def verify(source, environment, *, prepare_preview=False):
    if prepare_preview and environment != "preview":
        raise CheckFailed("只可準備預覽環境的照片桶")
    try:
        check(source, environment)
        return
    except PreviewBucketNotFound:
        if not prepare_preview:
            raise

    # 單一 404 不代表桶不存在。先以原有的預覽桶核對帳號，再確認名稱篩選結果為空。
    account, name = configured_bucket(source, "preview")
    if name != PREVIEW_PHOTOS or request(account, PREVIEW_STORAGE, "").get("name") != PREVIEW_STORAGE:
        raise CheckFailed("無法確認預覽帳號與既有儲存桶")
    if _buckets(account, f"?name_contains={name}").get("buckets") != []:
        raise CheckFailed("無法確認預覽照片桶不存在")
    if _buckets(account, "", create_preview=True).get("name") != name:
        raise CheckFailed("無法確認預覽照片桶建立結果")
    print("已建立預覽照片桶，重新確認桶名與公開網域")
    check(source, "preview")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    parser.add_argument("environment", choices=("preview", "production"))
    parser.add_argument("--prepare-preview", action="store_true", help="僅在確認預覽照片桶不存在時建立")
    args = parser.parse_args()
    try:
        verify(CONFIG.read_bytes(), args.environment, prepare_preview=args.prepare_preview)
    except CheckFailed as error:
        sys.exit(f"ASCENT_PHOTOS 預檢失敗，{error}")
    except (OSError, HTTPException, ValueError, KeyError, TypeError):
        sys.exit("ASCENT_PHOTOS 預檢失敗，請檢查設定與 Cloudflare API 連線")
    print(f"{args.environment} 的 ASCENT_PHOTOS 已確認無公開網域")
