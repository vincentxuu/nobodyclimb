"""在 D1 升級前，唯讀查核目標環境的攀登照片桶。需要 Python 3.11 以上。"""

import argparse
import json
import os
import re
import sys
import tomllib
from http.client import HTTPException, HTTPSConnection
from pathlib import Path

CONFIG = Path(__file__).resolve().parents[2] / "backend/wrangler.toml"


class CheckFailed(Exception):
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
    token = os.environ.get("CLOUDFLARE_API_TOKEN")
    if not token:
        raise CheckFailed("缺少 CLOUDFLARE_API_TOKEN")
    # 固定主機、只允許 GET，不轉址，也不輸出回應內容或授權資訊。
    client = HTTPSConnection("api.cloudflare.com", timeout=15)
    path = f"/client/v4/accounts/{account}/r2/buckets/{name}{suffix}"
    try:
        client.request("GET", path, headers={"Authorization": f"Bearer {token}"})
        response = client.getresponse()
        if response.status != 200:
            raise CheckFailed(f"R2 {suffix or 'bucket'} 回傳 HTTP {response.status}，請核對桶與權限")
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


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("environment", choices=("preview", "production"))
    env = parser.parse_args().environment
    try:
        check(CONFIG.read_bytes(), env)
    except CheckFailed as error:
        sys.exit(f"ASCENT_PHOTOS 預檢失敗，{error}")
    except (OSError, HTTPException, ValueError, KeyError, TypeError):
        sys.exit("ASCENT_PHOTOS 預檢失敗，請檢查設定與 Cloudflare API 連線")
    print(f"{env} 的 ASCENT_PHOTOS 已確認無公開網域")
