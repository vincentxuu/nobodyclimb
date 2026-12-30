-- NobodyClimb Database Schema for Cloudflare D1
-- 全量快照：由 backend/scripts/dump-schema.mjs 從 preview 資料庫產生，請勿手動編輯。
-- 改結構時：新增 backend/migrations/NNNN_*.sql，套用到 preview 後重新執行腳本更新本檔。

CREATE TABLE IF NOT EXISTS ai_config (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT DEFAULT (datetime('now'))
, description TEXT);

CREATE TABLE IF NOT EXISTS ai_documents (
  id TEXT PRIMARY KEY,
  type TEXT NOT NULL,               
  source_id TEXT NOT NULL,          
  text TEXT NOT NULL,               
  metadata TEXT,                    
  embedding_id TEXT,                
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_ai_documents_embedding ON ai_documents(embedding_id);
CREATE INDEX IF NOT EXISTS idx_ai_documents_source ON ai_documents(type, source_id);
CREATE INDEX IF NOT EXISTS idx_ai_documents_type ON ai_documents(type);
CREATE TRIGGER IF NOT EXISTS ai_documents_fts_delete
AFTER DELETE ON ai_documents BEGIN
  DELETE FROM ai_documents_fts WHERE doc_id = old.id;
END;
CREATE TRIGGER IF NOT EXISTS ai_documents_fts_insert
AFTER INSERT ON ai_documents BEGIN
  INSERT INTO ai_documents_fts(doc_id, text)
  VALUES (new.id, new.text);
END;
CREATE TRIGGER IF NOT EXISTS ai_documents_fts_update
AFTER UPDATE ON ai_documents BEGIN
  DELETE FROM ai_documents_fts WHERE doc_id = old.id;
  INSERT INTO ai_documents_fts(doc_id, text)
  VALUES (new.id, new.text);
END;

CREATE TABLE IF NOT EXISTS ai_flagged_responses (
  id TEXT PRIMARY KEY,
  query_log_id TEXT NOT NULL,
  flag_reason TEXT NOT NULL,        
  is_reviewed INTEGER NOT NULL DEFAULT 0,
  created_at TEXT DEFAULT (datetime('now')),

  FOREIGN KEY (query_log_id) REFERENCES ai_query_logs(id) ON DELETE CASCADE,
  UNIQUE (query_log_id, flag_reason)
);
CREATE INDEX IF NOT EXISTS idx_ai_flagged_created ON ai_flagged_responses(created_at);
CREATE INDEX IF NOT EXISTS idx_ai_flagged_reason ON ai_flagged_responses(flag_reason);
CREATE INDEX IF NOT EXISTS idx_ai_flagged_reviewed ON ai_flagged_responses(is_reviewed);

CREATE TABLE IF NOT EXISTS ai_prompts (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,               
  version INTEGER NOT NULL DEFAULT 1,
  content TEXT NOT NULL,            
  variables TEXT,                   
  status TEXT NOT NULL DEFAULT 'draft', 
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_ai_prompts_name ON ai_prompts(name);
CREATE INDEX IF NOT EXISTS idx_ai_prompts_status ON ai_prompts(name, status);

CREATE TABLE IF NOT EXISTS ai_query_logs (
  id TEXT PRIMARY KEY,
  user_id TEXT,                     
  query TEXT NOT NULL,              
  response TEXT,                    
  sources TEXT,                     
  latency_ms INTEGER,               
  token_count INTEGER,              
  feedback_score INTEGER,           
  feedback_text TEXT,               
  created_at TEXT DEFAULT (datetime('now')), query_type TEXT, model_used TEXT, retrieval_score REAL, self_reflection_triggered INTEGER DEFAULT 0, is_high_consumption INTEGER NOT NULL DEFAULT 0, groundedness_score REAL, auto_score INTEGER, embedding_ms INTEGER, retrieval_ms INTEGER, generation_ms INTEGER, cache_hit INTEGER NOT NULL DEFAULT 0, hyde_triggered INTEGER NOT NULL DEFAULT 0, pipeline_trace TEXT,

  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_ai_query_logs_cache ON ai_query_logs(cache_hit);
CREATE INDEX IF NOT EXISTS idx_ai_query_logs_created ON ai_query_logs(created_at);
CREATE INDEX IF NOT EXISTS idx_ai_query_logs_feedback ON ai_query_logs(feedback_score);
CREATE INDEX IF NOT EXISTS idx_ai_query_logs_user ON ai_query_logs(user_id);

CREATE TABLE IF NOT EXISTS ai_training_feedback (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  plan_id TEXT NOT NULL,
  rating TEXT NOT NULL,
  comment TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (user_id) REFERENCES users(id),
  FOREIGN KEY (plan_id) REFERENCES ai_training_plans(id)
);
CREATE INDEX IF NOT EXISTS idx_ai_training_feedback_plan ON ai_training_feedback(plan_id);
CREATE INDEX IF NOT EXISTS idx_ai_training_feedback_user ON ai_training_feedback(user_id);

CREATE TABLE IF NOT EXISTS ai_training_plans (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  personality_type TEXT NOT NULL,
  week_number INTEGER NOT NULL,
  difficulty_level INTEGER NOT NULL DEFAULT 2,
  plan_content TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT 'ai',
  model_id TEXT,
  prompt_tokens INTEGER,
  completion_tokens INTEGER,
  generated_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (user_id) REFERENCES users(id),
  UNIQUE(user_id, personality_type, week_number)
);
CREATE INDEX IF NOT EXISTS idx_ai_training_plans_lookup ON ai_training_plans(user_id, personality_type, week_number);
CREATE INDEX IF NOT EXISTS idx_ai_training_plans_user ON ai_training_plans(user_id);

CREATE TABLE IF NOT EXISTS areas (
  id TEXT PRIMARY KEY,
  crag_id TEXT NOT NULL,
  name TEXT NOT NULL,
  name_en TEXT,
  slug TEXT,
  description TEXT,
  description_en TEXT,
  image TEXT,
  bolt_count INTEGER DEFAULT 0,
  route_count INTEGER DEFAULT 0,
  sort_order INTEGER DEFAULT 0,
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now')),
  FOREIGN KEY (crag_id) REFERENCES crags(id)
);
CREATE INDEX IF NOT EXISTS idx_areas_crag_id ON areas(crag_id);

CREATE TABLE IF NOT EXISTS "biographies" (
  id TEXT PRIMARY KEY,
  user_id TEXT,
  name TEXT NOT NULL,
  slug TEXT UNIQUE NOT NULL,
  title TEXT,
  bio TEXT,
  avatar_url TEXT,
  cover_image TEXT,
  
  visibility TEXT DEFAULT 'private' CHECK (visibility IN ('private', 'public', 'unlisted')),
  
  achievements TEXT,
  social_links TEXT,
  tags_data TEXT,
  basic_info_data TEXT,
  
  one_liners_data TEXT,
  stories_data TEXT,
  
  youtube_channel_id TEXT,
  featured_video_id TEXT,
  
  total_likes INTEGER DEFAULT 0,
  total_views INTEGER DEFAULT 0,
  follower_count INTEGER DEFAULT 0,
  comment_count INTEGER DEFAULT 0,
  
  is_featured INTEGER DEFAULT 0,
  published_at TEXT,
  autosave_at TEXT,
  
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now')), guest_session_id TEXT REFERENCES guest_sessions(id) ON DELETE SET NULL, is_anonymous INTEGER DEFAULT 0, anonymous_name TEXT, claimed_at TEXT, height_cm INTEGER, arm_span_cm INTEGER, grade_targets TEXT,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_biographies_anonymous ON biographies(is_anonymous);
CREATE INDEX IF NOT EXISTS idx_biographies_featured ON biographies(is_featured) WHERE is_featured = 1;
CREATE INDEX IF NOT EXISTS idx_biographies_guest_session ON biographies(guest_session_id);
CREATE INDEX IF NOT EXISTS idx_biographies_slug ON biographies(slug);
CREATE INDEX IF NOT EXISTS idx_biographies_user ON biographies(user_id);
CREATE INDEX IF NOT EXISTS idx_biographies_visibility ON biographies(visibility) WHERE visibility = 'public';

CREATE TABLE IF NOT EXISTS biography_core_stories (
  id TEXT PRIMARY KEY,
  biography_id TEXT NOT NULL,
  question_id TEXT NOT NULL CHECK (question_id IN ('climbing_origin', 'climbing_meaning', 'advice_to_self')),
  content TEXT NOT NULL,
  display_order INTEGER DEFAULT 0,
  is_hidden INTEGER DEFAULT 0,
  hidden_reason TEXT,
  hidden_by TEXT,
  hidden_at TEXT,
  like_count INTEGER DEFAULT 0,
  comment_count INTEGER DEFAULT 0,
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now')), reaction_me_too_count INTEGER DEFAULT 0, reaction_plus_one_count INTEGER DEFAULT 0, reaction_well_said_count INTEGER DEFAULT 0,
  FOREIGN KEY (biography_id) REFERENCES biographies(id) ON DELETE CASCADE,
  FOREIGN KEY (hidden_by) REFERENCES users(id) ON DELETE SET NULL,
  UNIQUE (biography_id, question_id)
);
CREATE INDEX IF NOT EXISTS idx_core_stories_biography ON biography_core_stories(biography_id);
CREATE INDEX IF NOT EXISTS idx_core_stories_popular ON biography_core_stories(like_count DESC);
CREATE INDEX IF NOT EXISTS idx_core_stories_question ON biography_core_stories(question_id);

CREATE TABLE IF NOT EXISTS biography_instagrams (
  id TEXT PRIMARY KEY,
  biography_id TEXT NOT NULL,
  instagram_url TEXT NOT NULL,
  instagram_shortcode TEXT NOT NULL,
  media_type TEXT CHECK (media_type IS NULL OR media_type IN ('IMAGE', 'VIDEO', 'CAROUSEL', 'REEL')),
  thumbnail_url TEXT,
  caption TEXT,
  posted_at TEXT,
  relation_type TEXT NOT NULL CHECK (relation_type IN ('own_post', 'tagged', 'mentioned', 'completion_proof')),
  is_featured INTEGER DEFAULT 0,
  display_order INTEGER DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),

  FOREIGN KEY (biography_id) REFERENCES biographies(id) ON DELETE CASCADE,
  UNIQUE(biography_id, instagram_shortcode)
);

CREATE TABLE IF NOT EXISTS biography_likes (
  id TEXT PRIMARY KEY,
  biography_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),

  FOREIGN KEY (biography_id) REFERENCES biographies(id) ON DELETE CASCADE,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  UNIQUE(biography_id, user_id)
);

CREATE TABLE IF NOT EXISTS biography_one_liners (
  id TEXT PRIMARY KEY,
  biography_id TEXT NOT NULL,
  question_id TEXT NOT NULL,
  question_text TEXT,
  answer TEXT NOT NULL,
  source TEXT DEFAULT 'system' CHECK (source IN ('system', 'user')),
  display_order INTEGER DEFAULT 0,
  is_featured INTEGER DEFAULT 0,
  is_hidden INTEGER DEFAULT 0,
  hidden_reason TEXT,
  hidden_by TEXT,
  hidden_at TEXT,
  like_count INTEGER DEFAULT 0,
  comment_count INTEGER DEFAULT 0,
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now')), reaction_me_too_count INTEGER DEFAULT 0, reaction_plus_one_count INTEGER DEFAULT 0, reaction_well_said_count INTEGER DEFAULT 0,
  FOREIGN KEY (biography_id) REFERENCES biographies(id) ON DELETE CASCADE,
  FOREIGN KEY (hidden_by) REFERENCES users(id) ON DELETE SET NULL,
  UNIQUE (biography_id, question_id)
);
CREATE INDEX IF NOT EXISTS idx_one_liners_biography ON biography_one_liners(biography_id);
CREATE INDEX IF NOT EXISTS idx_one_liners_featured ON biography_one_liners(is_featured) WHERE is_featured = 1;
CREATE INDEX IF NOT EXISTS idx_one_liners_hidden ON biography_one_liners(is_hidden) WHERE is_hidden = 1;
CREATE INDEX IF NOT EXISTS idx_one_liners_popular ON biography_one_liners(like_count DESC);

CREATE TABLE IF NOT EXISTS biography_stories (
  id TEXT PRIMARY KEY,
  biography_id TEXT NOT NULL,
  question_id TEXT NOT NULL,
  question_text TEXT,
  category_id TEXT,
  content TEXT NOT NULL,
  source TEXT DEFAULT 'system' CHECK (source IN ('system', 'user')),
  display_order INTEGER DEFAULT 0,
  is_featured INTEGER DEFAULT 0,
  is_hidden INTEGER DEFAULT 0,
  hidden_reason TEXT,
  hidden_by TEXT,
  hidden_at TEXT,
  character_count INTEGER DEFAULT 0,
  like_count INTEGER DEFAULT 0,
  comment_count INTEGER DEFAULT 0,
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now')), reaction_me_too_count INTEGER DEFAULT 0, reaction_plus_one_count INTEGER DEFAULT 0, reaction_well_said_count INTEGER DEFAULT 0,
  FOREIGN KEY (biography_id) REFERENCES biographies(id) ON DELETE CASCADE,
  FOREIGN KEY (hidden_by) REFERENCES users(id) ON DELETE SET NULL,
  UNIQUE (biography_id, question_id)
);
CREATE INDEX IF NOT EXISTS idx_stories_biography ON biography_stories(biography_id);
CREATE INDEX IF NOT EXISTS idx_stories_category ON biography_stories(category_id);
CREATE INDEX IF NOT EXISTS idx_stories_featured ON biography_stories(is_featured) WHERE is_featured = 1;
CREATE INDEX IF NOT EXISTS idx_stories_hidden ON biography_stories(is_hidden) WHERE is_hidden = 1;
CREATE INDEX IF NOT EXISTS idx_stories_popular ON biography_stories(like_count DESC);

CREATE TABLE IF NOT EXISTS biography_videos (
  id TEXT PRIMARY KEY,
  biography_id TEXT NOT NULL,
  video_id TEXT NOT NULL,
  relation_type TEXT NOT NULL CHECK (relation_type IN ('own_content', 'featured_in', 'mentioned', 'recommended', 'completion_proof')),
  is_featured INTEGER DEFAULT 0,
  display_order INTEGER DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),

  FOREIGN KEY (biography_id) REFERENCES biographies(id) ON DELETE CASCADE,
  UNIQUE(biography_id, video_id)
);

CREATE TABLE IF NOT EXISTS biography_views (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,              
  biography_id TEXT NOT NULL,         
  view_count INTEGER NOT NULL DEFAULT 1,  
  first_viewed_at TEXT NOT NULL DEFAULT (datetime('now')),
  last_viewed_at TEXT NOT NULL DEFAULT (datetime('now')),

  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (biography_id) REFERENCES biographies(id) ON DELETE CASCADE,
  UNIQUE(user_id, biography_id)
);

CREATE TABLE IF NOT EXISTS bookmarks (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  entity_type TEXT NOT NULL CHECK (entity_type IN ('post', 'gallery', 'video', 'gym', 'crag', 'biography')),
  entity_id TEXT NOT NULL,
  created_at TEXT DEFAULT (datetime('now')),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  UNIQUE(user_id, entity_type, entity_id)
);

CREATE TABLE IF NOT EXISTS bucket_list_comments (
  id TEXT PRIMARY KEY,
  bucket_list_item_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  content TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),

  FOREIGN KEY (bucket_list_item_id) REFERENCES bucket_list_items(id) ON DELETE CASCADE,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS bucket_list_items (
  id TEXT PRIMARY KEY,
  biography_id TEXT NOT NULL,

  
  title TEXT NOT NULL,
  category TEXT DEFAULT 'other',
  description TEXT,
  target_grade TEXT,
  target_location TEXT,
  target_date TEXT,

  
  status TEXT DEFAULT 'active',  
  completed_at TEXT,

  
  enable_progress INTEGER DEFAULT 0,
  progress_mode TEXT,  
  progress INTEGER DEFAULT 0,
  milestones TEXT,  

  
  completion_story TEXT,
  psychological_insights TEXT,
  technical_insights TEXT,
  completion_media TEXT,  

  
  is_public INTEGER DEFAULT 1,
  likes_count INTEGER DEFAULT 0,
  inspired_count INTEGER DEFAULT 0,
  comments_count INTEGER DEFAULT 0,

  
  sort_order INTEGER DEFAULT 0,
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now')), route_id TEXT REFERENCES routes(id) ON DELETE SET NULL,

  FOREIGN KEY (biography_id) REFERENCES biographies(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_bucket_list_route ON bucket_list_items(route_id);

CREATE TABLE IF NOT EXISTS bucket_list_likes (
  id TEXT PRIMARY KEY,
  bucket_list_item_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),

  FOREIGN KEY (bucket_list_item_id) REFERENCES bucket_list_items(id) ON DELETE CASCADE,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  UNIQUE(bucket_list_item_id, user_id)
);

CREATE TABLE IF NOT EXISTS bucket_list_references (
  id TEXT PRIMARY KEY,
  source_item_id TEXT NOT NULL,
  target_biography_id TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),

  copy_item_id TEXT REFERENCES bucket_list_items(id) ON DELETE SET NULL,
  FOREIGN KEY (source_item_id) REFERENCES bucket_list_items(id) ON DELETE CASCADE,
  FOREIGN KEY (target_biography_id) REFERENCES biographies(id) ON DELETE CASCADE,
  UNIQUE(source_item_id, target_biography_id)
);

CREATE TABLE IF NOT EXISTS chat_messages (
  id TEXT PRIMARY KEY,               -- UUID
  session_id TEXT NOT NULL,
  role TEXT NOT NULL CHECK(role IN ('user', 'assistant')),
  content TEXT NOT NULL,
  suggested_questions TEXT,          -- JSON array，僅 assistant 訊息使用
  query_id TEXT,                     -- 對應 ai_query_logs.id，僅 assistant 訊息
  created_at INTEGER NOT NULL, sources TEXT, status TEXT,       -- Unix timestamp（秒）

  FOREIGN KEY (session_id) REFERENCES chat_sessions(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_chat_messages_session_id ON chat_messages(session_id, created_at ASC);

CREATE TABLE IF NOT EXISTS chat_sessions (
  id TEXT PRIMARY KEY,               -- UUID
  user_id INTEGER NOT NULL,
  title TEXT NOT NULL,               -- 取自第一則 user 訊息（前 50 字）
  created_at INTEGER NOT NULL,       -- Unix timestamp（秒）
  updated_at INTEGER NOT NULL,       -- Unix timestamp（秒）

  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_chat_sessions_user_id ON chat_sessions(user_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS choice_answers (
  id TEXT PRIMARY KEY,
  biography_id TEXT NOT NULL,
  question_id TEXT NOT NULL,
  option_id TEXT,
  custom_text TEXT,
  follow_up_text TEXT,
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now')),
  FOREIGN KEY (biography_id) REFERENCES biographies(id) ON DELETE CASCADE,
  UNIQUE (biography_id, question_id)
);
CREATE INDEX IF NOT EXISTS idx_choice_answers_biography ON choice_answers(biography_id);
CREATE INDEX IF NOT EXISTS idx_choice_answers_option ON choice_answers(option_id);

CREATE TABLE IF NOT EXISTS choice_options (
  id TEXT PRIMARY KEY,
  question_id TEXT NOT NULL,
  label TEXT NOT NULL,
  value TEXT NOT NULL,
  sort_order INTEGER DEFAULT 0,
  is_other INTEGER DEFAULT 0,
  response_template TEXT,
  created_at TEXT DEFAULT (datetime('now')),
  FOREIGN KEY (question_id) REFERENCES choice_questions(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_choice_options_question ON choice_options(question_id);

CREATE TABLE IF NOT EXISTS choice_questions (
  id TEXT PRIMARY KEY,
  question TEXT NOT NULL,
  hint TEXT,
  follow_up_prompt TEXT,
  follow_up_placeholder TEXT,
  display_order INTEGER DEFAULT 0,
  is_active INTEGER DEFAULT 1,
  stage TEXT DEFAULT 'onboarding',
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS climber_ranks (
  id TEXT PRIMARY KEY,                    -- foothill, wall, ridge, summit
  name TEXT NOT NULL UNIQUE,              -- 英文識別名
  display_name TEXT NOT NULL,             -- 顯示名稱（麓、壁、稜、巔）
  min_score INTEGER NOT NULL DEFAULT 0,   -- 達到此段位所需最低積分
  daily_ai_limit INTEGER NOT NULL,        -- 每日 AI 使用次數上限
  color TEXT NOT NULL,                    -- 前端顯示色彩 token
  description TEXT,                       -- 段位說明
  created_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS climbing_locations (
  id TEXT PRIMARY KEY,
  biography_id TEXT NOT NULL,
  location TEXT NOT NULL,             
  country TEXT NOT NULL,              
  visit_year TEXT,                    
  notes TEXT,                         
  photos TEXT,                        
  is_public INTEGER NOT NULL DEFAULT 1,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),

  FOREIGN KEY (biography_id) REFERENCES biographies(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS "comments" (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  entity_type TEXT NOT NULL CHECK (
    entity_type IN (
      'biography', 'post', 'bucket_list_item',
      'core_story', 'one_liner', 'story',
      'gallery', 'video', 'gym', 'crag', 'route',
      'route_story'  
    )
  ),
  entity_id TEXT NOT NULL,
  content TEXT NOT NULL,
  parent_id TEXT,
  like_count INTEGER DEFAULT 0,
  reply_count INTEGER DEFAULT 0,
  is_hidden INTEGER DEFAULT 0,
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now')),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (parent_id) REFERENCES "comments"(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_comments_created ON comments(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_comments_entity ON comments(entity_type, entity_id);
CREATE INDEX IF NOT EXISTS idx_comments_parent ON comments(parent_id);
CREATE INDEX IF NOT EXISTS idx_comments_user ON comments(user_id);

CREATE TABLE IF NOT EXISTS content_claims (
    id TEXT PRIMARY KEY,
    guest_session_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    biography_id TEXT NOT NULL,
    
    kept_anonymous INTEGER DEFAULT 0,
    
    claimed_at TEXT DEFAULT (datetime('now')),
    FOREIGN KEY (guest_session_id) REFERENCES guest_sessions(id) ON DELETE CASCADE,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (biography_id) REFERENCES biographies(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_content_claims_session ON content_claims(guest_session_id);
CREATE INDEX IF NOT EXISTS idx_content_claims_user ON content_claims(user_id);

CREATE TABLE IF NOT EXISTS "content_reactions" (
  id TEXT PRIMARY KEY DEFAULT (lower(hex(randomblob(16)))),

  
  content_type TEXT NOT NULL CHECK(content_type IN (
    'core_story', 'one_liner', 'story',
    'route_story'  
  )),
  content_id TEXT NOT NULL,

  
  reaction_type TEXT NOT NULL CHECK(reaction_type IN (
    'me_too',      
    'plus_one',    
    'well_said',   
    'helpful'      
  )),

  
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,

  
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,

  
  UNIQUE(content_type, content_id, reaction_type, user_id)
);
CREATE INDEX IF NOT EXISTS idx_reactions_content ON content_reactions(content_type, content_id);
CREATE INDEX IF NOT EXISTS idx_reactions_type ON content_reactions(reaction_type);
CREATE INDEX IF NOT EXISTS idx_reactions_user ON content_reactions(user_id);

CREATE TABLE IF NOT EXISTS core_story_questions (
  id TEXT PRIMARY KEY CHECK (id IN ('climbing_origin', 'climbing_meaning', 'advice_to_self')),
  title TEXT NOT NULL,
  subtitle TEXT,
  placeholder TEXT,
  display_order INTEGER DEFAULT 0,
  is_active INTEGER DEFAULT 1,
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_core_story_questions_order ON core_story_questions(display_order);

CREATE TABLE IF NOT EXISTS crags (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  slug TEXT UNIQUE NOT NULL,
  description TEXT,
  location TEXT,
  region TEXT,
  latitude REAL,
  longitude REAL,
  altitude INTEGER,
  rock_type TEXT,
  climbing_types TEXT, -- JSON array: ["sport", "trad", "boulder"]
  difficulty_range TEXT, -- e.g., "5.6-5.13a"
  route_count INTEGER DEFAULT 0,
  bolt_count INTEGER DEFAULT 0,
  cover_image TEXT,
  images TEXT, -- JSON array
  is_featured INTEGER DEFAULT 0,
  access_info TEXT,
  parking_info TEXT,
  approach_time INTEGER, -- minutes
  best_seasons TEXT, -- JSON array
  restrictions TEXT,
  rating_avg REAL DEFAULT 0,
  review_count INTEGER DEFAULT 0,
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now'))
, metadata_source TEXT, metadata_source_url TEXT, metadata_maintainer TEXT, metadata_maintainer_url TEXT, live_video_id TEXT, live_video_title TEXT, live_video_description TEXT, transportation TEXT, amenities TEXT, google_maps_url TEXT, height_min INTEGER, height_max INTEGER, tide_location_id TEXT);

CREATE TABLE IF NOT EXISTS enablement (
  subject_type TEXT NOT NULL,
  subject_id TEXT NOT NULL,
  component_type TEXT NOT NULL,
  component_id TEXT NOT NULL,
  pinned_version_id TEXT,
  source_plugin_id TEXT,
  enabled INTEGER NOT NULL DEFAULT 1,
  created_at TEXT DEFAULT (datetime('now')),
  PRIMARY KEY (subject_type, subject_id, component_type, component_id)
);

CREATE TABLE IF NOT EXISTS follows (
  id TEXT PRIMARY KEY,
  follower_id TEXT NOT NULL,
  following_id TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),

  FOREIGN KEY (follower_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (following_id) REFERENCES users(id) ON DELETE CASCADE,
  UNIQUE(follower_id, following_id)
);

CREATE TABLE IF NOT EXISTS galleries (
  id TEXT PRIMARY KEY,
  author_id TEXT NOT NULL,
  title TEXT NOT NULL,
  slug TEXT UNIQUE NOT NULL,
  description TEXT,
  cover_image TEXT,
  is_featured INTEGER DEFAULT 0,
  view_count INTEGER DEFAULT 0,
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now')),
  FOREIGN KEY (author_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS gallery_images (
  id TEXT PRIMARY KEY,
  gallery_id TEXT NOT NULL,
  image_url TEXT NOT NULL,
  thumbnail_url TEXT,
  caption TEXT,
  sort_order INTEGER DEFAULT 0,
  created_at TEXT DEFAULT (datetime('now')), location_country TEXT, location_city TEXT, location_spot TEXT,
  FOREIGN KEY (gallery_id) REFERENCES galleries(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS goal_drafts (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  action TEXT NOT NULL CHECK (action IN ('create', 'progress', 'achieve')),
  goal_id TEXT,
  payload TEXT NOT NULL,
  operation_id TEXT,
  goal_title TEXT,
  approval_token_hash TEXT NOT NULL,
  undo_token_hash TEXT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'confirmed', 'discarded', 'undone')),
  expires_at TEXT NOT NULL,
  undo_expires_at TEXT,
  snapshot TEXT,
  goal_revision TEXT,
  created_at TEXT NOT NULL,
  confirmed_at TEXT,
  discarded_at TEXT,
  undone_at TEXT,
  recovery_id TEXT,
  query_log_id TEXT,
  CHECK (action = 'create' OR goal_id IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS idx_goal_drafts_user ON goal_drafts(user_id);
CREATE INDEX IF NOT EXISTS idx_goal_drafts_expiry ON goal_drafts(COALESCE(undo_expires_at, expires_at));
CREATE UNIQUE INDEX IF NOT EXISTS idx_goal_drafts_operation ON goal_drafts(user_id, operation_id) WHERE operation_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_goal_drafts_recovery ON goal_drafts(user_id,expires_at)
WHERE status='pending' AND recovery_id IS NOT NULL;

-- 模型重送換票後，舊交付狀態立即失效。本人主動續編時會同時換發新的版本識別碼。
CREATE TRIGGER IF NOT EXISTS invalidate_goal_draft_recovery
AFTER UPDATE OF approval_token_hash, payload ON goal_drafts
WHEN OLD.recovery_id IS NOT NULL AND NEW.recovery_id IS OLD.recovery_id
  AND (NEW.approval_token_hash IS NOT OLD.approval_token_hash OR NEW.payload IS NOT OLD.payload)
BEGIN
  UPDATE goal_drafts SET recovery_id=NULL, query_log_id=NULL WHERE id=NEW.id;
END;


CREATE TABLE IF NOT EXISTS guest_sessions (
    id TEXT PRIMARY KEY,
    
    first_visit_at TEXT NOT NULL DEFAULT (datetime('now')),
    last_visit_at TEXT NOT NULL DEFAULT (datetime('now')),
    page_views INTEGER DEFAULT 0,
    time_spent_seconds INTEGER DEFAULT 0,
    biography_views INTEGER DEFAULT 0,
    
    is_eligible_to_share INTEGER DEFAULT 0,
    eligible_at TEXT,
    
    contact_email TEXT,
    
    claimed_by_user_id TEXT,
    claimed_at TEXT,
    
    created_at TEXT DEFAULT (datetime('now')),
    updated_at TEXT DEFAULT (datetime('now')),
    FOREIGN KEY (claimed_by_user_id) REFERENCES users(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_guest_sessions_claimed ON guest_sessions(claimed_by_user_id);
CREATE INDEX IF NOT EXISTS idx_guest_sessions_email ON guest_sessions(contact_email);

CREATE TABLE IF NOT EXISTS gyms (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  slug TEXT UNIQUE NOT NULL,
  description TEXT,
  address TEXT,
  city TEXT,
  region TEXT,
  latitude REAL,
  longitude REAL,
  phone TEXT,
  email TEXT,
  website TEXT,
  cover_image TEXT,
  is_featured INTEGER DEFAULT 0,
  opening_hours TEXT, -- JSON string
  facilities TEXT, -- JSON array
  price_info TEXT, -- JSON object
  rating_avg REAL DEFAULT 0,
  review_count INTEGER DEFAULT 0,
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now'))
, district TEXT, status TEXT NOT NULL DEFAULT 'active'
  CHECK (status IN ('active', 'closed', 'suspended', 'unverified')), closed_at TEXT, status_note TEXT, status_checked_at TEXT, deleted_at TEXT);
CREATE INDEX IF NOT EXISTS idx_gyms_district ON gyms(district);
CREATE INDEX IF NOT EXISTS idx_gyms_visibility ON gyms(deleted_at, status);

CREATE TABLE IF NOT EXISTS hook_execution (
  id TEXT PRIMARY KEY,
  hook_id TEXT NOT NULL,
  session_id TEXT,
  decision TEXT,
  duration_ms INTEGER,
  error TEXT,
  executed_at TEXT DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_hook_execution_hook ON hook_execution(hook_id, executed_at);

CREATE TABLE IF NOT EXISTS hooks (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  description TEXT,
  event TEXT NOT NULL,
  hook_type TEXT NOT NULL DEFAULT 'gate',
  implementation TEXT NOT NULL,
  config TEXT,
  priority INTEGER NOT NULL DEFAULT 100,
  enabled INTEGER NOT NULL DEFAULT 1,
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now'))
, matcher TEXT, handler_type TEXT NOT NULL DEFAULT 'builtin', handler_ref TEXT, blocking INTEGER NOT NULL DEFAULT 1, timeout_ms INTEGER NOT NULL DEFAULT 5000, on_failure TEXT NOT NULL DEFAULT 'fail_open', source_plugin_id TEXT);
CREATE INDEX IF NOT EXISTS idx_hooks_event ON hooks(event, enabled, priority);

CREATE TABLE IF NOT EXISTS "likes" (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  entity_type TEXT NOT NULL CHECK (
    entity_type IN (
      'biography', 'post', 'bucket_list_item',
      'core_story', 'one_liner', 'story',
      'gallery', 'video', 'gym', 'crag', 'route',
      'route_story'  
    )
  ),
  entity_id TEXT NOT NULL,
  created_at TEXT DEFAULT (datetime('now')),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  UNIQUE (user_id, entity_type, entity_id)
);
CREATE INDEX IF NOT EXISTS idx_likes_created ON likes(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_likes_entity ON likes(entity_type, entity_id);
CREATE INDEX IF NOT EXISTS idx_likes_user ON likes(user_id);

CREATE TABLE IF NOT EXISTS mcp_credential (
  user_id TEXT NOT NULL,
  server_id TEXT NOT NULL,
  token_ref TEXT NOT NULL,
  scopes TEXT,
  expires_at TEXT,
  PRIMARY KEY (user_id, server_id)
);

CREATE TABLE IF NOT EXISTS mcp_server (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL DEFAULT 'default',
  name TEXT NOT NULL,
  description TEXT,
  transport TEXT NOT NULL DEFAULT 'streamable_http',
  url TEXT,
  auth_type TEXT DEFAULT 'none',
  secret_ref TEXT,
  enabled INTEGER NOT NULL DEFAULT 1,
  health_status TEXT DEFAULT 'unknown',
  last_health_check TEXT,
  source_plugin_id TEXT,
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now')),
  config_revision INTEGER NOT NULL DEFAULT 0 CHECK (config_revision >= 0),
  UNIQUE (tenant_id, name)
);

CREATE TABLE IF NOT EXISTS notification_preferences (
  user_id TEXT PRIMARY KEY,

  
  goal_liked INTEGER NOT NULL DEFAULT 1,
  goal_commented INTEGER NOT NULL DEFAULT 1,
  goal_referenced INTEGER NOT NULL DEFAULT 1,
  post_liked INTEGER NOT NULL DEFAULT 1,
  post_commented INTEGER NOT NULL DEFAULT 1,
  biography_liked INTEGER NOT NULL DEFAULT 1,
  biography_commented INTEGER NOT NULL DEFAULT 1,

  
  core_story_liked INTEGER NOT NULL DEFAULT 1,
  core_story_commented INTEGER NOT NULL DEFAULT 1,
  one_liner_liked INTEGER NOT NULL DEFAULT 1,
  one_liner_commented INTEGER NOT NULL DEFAULT 1,
  story_liked INTEGER NOT NULL DEFAULT 1,
  story_commented INTEGER NOT NULL DEFAULT 1,

  
  new_follower INTEGER NOT NULL DEFAULT 1,

  
  story_featured INTEGER NOT NULL DEFAULT 1,
  goal_completed INTEGER NOT NULL DEFAULT 1,

  
  email_digest INTEGER NOT NULL DEFAULT 0,

  
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),

  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS "notifications" (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  
  
  
  
  
  
  
  type TEXT NOT NULL CHECK (type IN (
    'goal_completed', 'goal_liked', 'goal_commented', 'goal_referenced',
    'new_follower',
    'biography_liked', 'biography_commented',
    'post_liked', 'post_commented',
    'core_story_liked', 'core_story_commented',
    'one_liner_liked', 'one_liner_commented',
    'story_liked', 'story_commented',
    'story_featured', 'system_announcement'
  )),
  actor_id TEXT,
  target_id TEXT,
  title TEXT NOT NULL DEFAULT '',
  message TEXT NOT NULL DEFAULT '',
  is_read INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_notifications_created ON notifications(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_notifications_type ON notifications(type);
CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(user_id);
CREATE INDEX IF NOT EXISTS idx_notifications_user_unread ON notifications(user_id, is_read) WHERE is_read = 0;

CREATE TABLE IF NOT EXISTS one_liner_questions (
  id TEXT PRIMARY KEY,
  question TEXT NOT NULL,
  format_hint TEXT,
  placeholder TEXT,
  category TEXT,
  display_order INTEGER DEFAULT 0,
  is_active INTEGER DEFAULT 1,
  is_core INTEGER DEFAULT 0,
  created_by TEXT,
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now')),
  FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_one_liner_questions_active ON one_liner_questions(is_active) WHERE is_active = 1;
CREATE INDEX IF NOT EXISTS idx_one_liner_questions_core ON one_liner_questions(is_core) WHERE is_core = 1;
CREATE INDEX IF NOT EXISTS idx_one_liner_questions_order ON one_liner_questions(display_order);

CREATE TABLE IF NOT EXISTS personality_evolution (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  from_type TEXT,
  to_type TEXT NOT NULL,
  power_pct REAL NOT NULL,
  goal_pct REAL NOT NULL,
  bold_pct REAL NOT NULL,
  style_spectrum REAL,
  trigger TEXT NOT NULL,
  consecutive_count INTEGER DEFAULT 1,
  calculated_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_evolution_date ON personality_evolution(calculated_at);
CREATE INDEX IF NOT EXISTS idx_evolution_user ON personality_evolution(user_id);

CREATE TABLE IF NOT EXISTS plugin_install (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL DEFAULT 'default',
  subject_type TEXT NOT NULL,
  subject_id TEXT NOT NULL,
  plugin_version_id TEXT NOT NULL REFERENCES plugin_version(id),
  installed_at TEXT DEFAULT (datetime('now')),
  UNIQUE (tenant_id, subject_type, subject_id, plugin_version_id)
);
CREATE INDEX IF NOT EXISTS idx_plugin_install_subject ON plugin_install(subject_type, subject_id);

CREATE TABLE IF NOT EXISTS plugin_version (
  id TEXT PRIMARY KEY,
  plugin_id TEXT NOT NULL,
  name TEXT NOT NULL,
  description TEXT,
  semver TEXT NOT NULL,
  manifest TEXT NOT NULL,
  source_type TEXT,
  signature TEXT,
  created_at TEXT DEFAULT (datetime('now')),
  UNIQUE (plugin_id, semver)
);

CREATE TABLE IF NOT EXISTS post_tags (
  post_id TEXT NOT NULL,
  tag TEXT NOT NULL,
  PRIMARY KEY (post_id, tag),
  FOREIGN KEY (post_id) REFERENCES posts(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS posts (
  id TEXT PRIMARY KEY,
  author_id TEXT NOT NULL,
  title TEXT NOT NULL,
  slug TEXT UNIQUE NOT NULL,
  excerpt TEXT,
  content TEXT NOT NULL,
  cover_image TEXT,
  status TEXT DEFAULT 'draft' CHECK (status IN ('draft', 'published', 'archived')),
  is_featured INTEGER DEFAULT 0,
  view_count INTEGER DEFAULT 0,
  lang TEXT CHECK (lang IN ('zh', 'en', 'ja')),
  published_at TEXT,
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now')), category TEXT,
  FOREIGN KEY (author_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS quiz_results (
  id TEXT PRIMARY KEY,
  user_id TEXT,
  personality_type TEXT NOT NULL,
  power_pct INTEGER NOT NULL DEFAULT 50,
  goal_pct INTEGER NOT NULL DEFAULT 50,
  bold_pct INTEGER NOT NULL DEFAULT 50,
  grit_index INTEGER,
  flow_index INTEGER,
  answers TEXT NOT NULL DEFAULT '[]',
  version INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (user_id) REFERENCES users(id)
);
CREATE INDEX IF NOT EXISTS idx_quiz_results_created_at ON quiz_results(created_at);
CREATE INDEX IF NOT EXISTS idx_quiz_results_personality_type ON quiz_results(personality_type);
CREATE INDEX IF NOT EXISTS idx_quiz_results_user_id ON quiz_results(user_id);

CREATE TABLE IF NOT EXISTS refresh_tokens (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  token_hash TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  created_at TEXT DEFAULT (datetime('now')),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS reviews (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  entity_type TEXT NOT NULL CHECK (entity_type IN ('gym', 'crag')),
  entity_id TEXT NOT NULL,
  rating INTEGER NOT NULL CHECK (rating >= 1 AND rating <= 5),
  content TEXT,
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now')),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS route_stories (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  route_id TEXT NOT NULL,

  
  story_type TEXT NOT NULL CHECK (story_type IN (
    'beta',              
    'experience',        
    'first_ascent',      
    'history',           
    'safety',            
    'conditions',        
    'gear',              
    'approach',          
    'other'              
  )),

  
  title TEXT,                           
  content TEXT NOT NULL,                

  
  photos TEXT,                          
  youtube_url TEXT,                     
  instagram_url TEXT,                   

  
  visibility TEXT DEFAULT 'public' CHECK (visibility IN ('public', 'community', 'private')),
  is_featured INTEGER DEFAULT 0,        
  is_verified INTEGER DEFAULT 0,        

  
  like_count INTEGER DEFAULT 0,
  comment_count INTEGER DEFAULT 0,
  helpful_count INTEGER DEFAULT 0,      

  
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now')),

  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (route_id) REFERENCES routes(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_route_stories_created ON route_stories(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_route_stories_featured ON route_stories(is_featured);
CREATE INDEX IF NOT EXISTS idx_route_stories_route ON route_stories(route_id);
CREATE INDEX IF NOT EXISTS idx_route_stories_type ON route_stories(story_type);
CREATE INDEX IF NOT EXISTS idx_route_stories_user ON route_stories(user_id);
CREATE INDEX IF NOT EXISTS idx_route_stories_visibility ON route_stories(visibility);

CREATE TABLE IF NOT EXISTS route_videos (
  id TEXT PRIMARY KEY,
  route_id TEXT NOT NULL,
  video_id TEXT NOT NULL,
  sort_order INTEGER DEFAULT 0,
  created_at TEXT DEFAULT (datetime('now')),
  FOREIGN KEY (route_id) REFERENCES routes(id) ON DELETE CASCADE,
  FOREIGN KEY (video_id) REFERENCES videos(id) ON DELETE CASCADE,
  UNIQUE(route_id, video_id)
);
CREATE INDEX IF NOT EXISTS idx_route_videos_route ON route_videos(route_id);
CREATE INDEX IF NOT EXISTS idx_route_videos_video ON route_videos(video_id);

CREATE TABLE IF NOT EXISTS routes (
  id TEXT PRIMARY KEY,
  crag_id TEXT NOT NULL,
  name TEXT NOT NULL,
  grade TEXT,
  grade_system TEXT DEFAULT 'yds', -- yds, french, v-scale
  height INTEGER, -- meters
  bolt_count INTEGER,
  route_type TEXT CHECK (route_type IN ('sport', 'trad', 'boulder', 'mixed')),
  description TEXT,
  first_ascent TEXT,
  created_at TEXT DEFAULT (datetime('now')), ascent_count INTEGER DEFAULT 0, story_count INTEGER DEFAULT 0, community_rating_avg REAL DEFAULT 0, community_rating_count INTEGER DEFAULT 0, area_id TEXT REFERENCES areas(id), sector_id TEXT REFERENCES sectors(id), name_en TEXT, type_en TEXT, first_ascent_date TEXT, first_ascent_en TEXT, safety_rating TEXT, status TEXT DEFAULT 'published', sector_en TEXT, tips TEXT, protection TEXT, anchor_type TEXT,
  FOREIGN KEY (crag_id) REFERENCES crags(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_routes_area_id ON routes(area_id);
CREATE INDEX IF NOT EXISTS idx_routes_sector_id ON routes(sector_id);

CREATE TABLE IF NOT EXISTS sectors (
  id TEXT PRIMARY KEY,
  area_id TEXT NOT NULL,
  name TEXT NOT NULL,
  name_en TEXT,
  sort_order INTEGER DEFAULT 0,
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now')),
  FOREIGN KEY (area_id) REFERENCES areas(id)
);
CREATE INDEX IF NOT EXISTS idx_sectors_area_id ON sectors(area_id);

CREATE TABLE IF NOT EXISTS share_eligibility_config (
    id TEXT PRIMARY KEY DEFAULT 'default',
    min_page_views INTEGER DEFAULT 5,
    min_biography_views INTEGER DEFAULT 3,
    min_time_spent_minutes INTEGER DEFAULT 5,
    require_all INTEGER DEFAULT 0,  
    updated_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS skill (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL DEFAULT 'default',
  slug TEXT NOT NULL,
  display_name TEXT,
  scope TEXT NOT NULL DEFAULT 'org',
  owner_id TEXT,
  source TEXT NOT NULL DEFAULT 'custom',
  latest_version_id TEXT,
  created_at TEXT DEFAULT (datetime('now')),
  UNIQUE (tenant_id, scope, slug)
);
CREATE INDEX IF NOT EXISTS idx_skill_tenant_scope ON skill(tenant_id, scope);

CREATE TABLE IF NOT EXISTS skill_binding (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL DEFAULT 'default',
  subject_type TEXT NOT NULL,
  subject_id TEXT NOT NULL,
  skill_id TEXT NOT NULL REFERENCES skill(id) ON DELETE CASCADE,
  pinned_version_id TEXT,
  enabled INTEGER NOT NULL DEFAULT 1,
  created_at TEXT DEFAULT (datetime('now')),
  UNIQUE (subject_type, subject_id, skill_id)
);
CREATE INDEX IF NOT EXISTS idx_skill_binding_subject ON skill_binding(subject_type, subject_id, enabled);

CREATE TABLE IF NOT EXISTS skill_file (
  id TEXT PRIMARY KEY,
  version_id TEXT NOT NULL REFERENCES skill_version(id) ON DELETE CASCADE,
  path TEXT NOT NULL,
  blob_key TEXT NOT NULL,
  size_bytes INTEGER,
  content_type TEXT,
  UNIQUE (version_id, path)
);

CREATE TABLE IF NOT EXISTS skill_invocation (
  id TEXT PRIMARY KEY,
  version_id TEXT NOT NULL,
  session_id TEXT,
  triggered_at TEXT DEFAULT (datetime('now')),
  outcome TEXT
);
CREATE INDEX IF NOT EXISTS idx_skill_invocation_version ON skill_invocation(version_id, triggered_at);

CREATE TABLE IF NOT EXISTS skill_version (
  id TEXT PRIMARY KEY,
  skill_id TEXT NOT NULL REFERENCES skill(id) ON DELETE CASCADE,
  version_number INTEGER NOT NULL,
  name TEXT NOT NULL,
  description TEXT NOT NULL,
  body TEXT,
  allowed_tools TEXT,
  content_hash TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft',
  token_count INTEGER,
  metadata TEXT,
  published_at TEXT,
  created_at TEXT DEFAULT (datetime('now')),
  UNIQUE (skill_id, version_number)
);
CREATE INDEX IF NOT EXISTS idx_skill_version_skill ON skill_version(skill_id, status);

CREATE TABLE IF NOT EXISTS story_categories (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  icon TEXT,
  description TEXT,
  display_order INTEGER DEFAULT 0,
  is_active INTEGER DEFAULT 1,
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_story_categories_active ON story_categories(is_active) WHERE is_active = 1;
CREATE INDEX IF NOT EXISTS idx_story_categories_order ON story_categories(display_order);

CREATE TABLE IF NOT EXISTS "story_prompts" (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  biography_id TEXT NOT NULL,
  question_id TEXT NOT NULL,          
  category TEXT NOT NULL,
  prompted_at TEXT NOT NULL DEFAULT (datetime('now')),
  completed_at TEXT,
  dismissed_count INTEGER NOT NULL DEFAULT 0,
  last_dismissed_at TEXT,

  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (biography_id) REFERENCES biographies(id) ON DELETE CASCADE,
  FOREIGN KEY (question_id) REFERENCES story_questions(id) ON DELETE CASCADE,
  UNIQUE(biography_id, question_id)
);
CREATE INDEX IF NOT EXISTS idx_story_prompts_biography ON story_prompts(biography_id);
CREATE INDEX IF NOT EXISTS idx_story_prompts_category ON story_prompts(category);
CREATE INDEX IF NOT EXISTS idx_story_prompts_prompted ON story_prompts(prompted_at);
CREATE INDEX IF NOT EXISTS idx_story_prompts_question ON story_prompts(question_id);
CREATE INDEX IF NOT EXISTS idx_story_prompts_user ON story_prompts(user_id);

CREATE TABLE IF NOT EXISTS story_questions (
  id TEXT PRIMARY KEY,
  category_id TEXT NOT NULL,
  title TEXT NOT NULL,
  subtitle TEXT,
  placeholder TEXT,
  difficulty TEXT DEFAULT 'easy' CHECK (difficulty IN ('easy', 'medium', 'deep')),
  display_order INTEGER DEFAULT 0,
  is_active INTEGER DEFAULT 1,
  created_by TEXT,
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now')),
  FOREIGN KEY (category_id) REFERENCES story_categories(id) ON DELETE CASCADE,
  FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_story_questions_active ON story_questions(is_active) WHERE is_active = 1;
CREATE INDEX IF NOT EXISTS idx_story_questions_category ON story_questions(category_id);
CREATE INDEX IF NOT EXISTS idx_story_questions_difficulty ON story_questions(difficulty);
CREATE INDEX IF NOT EXISTS idx_story_questions_order ON story_questions(display_order);

CREATE TABLE IF NOT EXISTS tool_snapshot (
  id TEXT PRIMARY KEY,
  server_id TEXT NOT NULL REFERENCES mcp_server(id) ON DELETE CASCADE,
  tool_name TEXT NOT NULL,
  qualified_key TEXT NOT NULL,
  description TEXT NOT NULL,
  input_schema TEXT NOT NULL,
  schema_hash TEXT NOT NULL,
  first_seen_at TEXT DEFAULT (datetime('now')),
  last_seen_at TEXT DEFAULT (datetime('now')),
  removed_at TEXT,
  read_only_hint INTEGER NOT NULL DEFAULT 0 CHECK (read_only_hint IN (0, 1)),
  read_only_approved_at TEXT,
  read_only_revision INTEGER NOT NULL DEFAULT 0,
  UNIQUE (server_id, tool_name, schema_hash)
);
CREATE INDEX IF NOT EXISTS idx_tool_snapshot_qualified ON tool_snapshot(qualified_key);
CREATE INDEX IF NOT EXISTS idx_tool_snapshot_server ON tool_snapshot(server_id, removed_at);

-- 管理員可能分頁檢視伺服器與工具。版本綁定畫面上的設定，健康檢查不影響版本。
CREATE TRIGGER IF NOT EXISTS advance_mcp_server_config_revision
AFTER UPDATE OF tenant_id, name, description, url, transport, auth_type, secret_ref, enabled, source_plugin_id ON mcp_server
WHEN (OLD.tenant_id, OLD.name, OLD.description, OLD.url, OLD.transport, OLD.auth_type, OLD.secret_ref, OLD.enabled, OLD.source_plugin_id)
  IS NOT (NEW.tenant_id, NEW.name, NEW.description, NEW.url, NEW.transport, NEW.auth_type, NEW.secret_ref, NEW.enabled, NEW.source_plugin_id)
BEGIN
  UPDATE mcp_server SET config_revision = OLD.config_revision + 1 WHERE id = NEW.id;
END;

-- 連線目標或權限變更後，先前探索到的工具不代表新服務，不能沿用舊核准。
CREATE TRIGGER IF NOT EXISTS retire_mcp_snapshots_on_server_change
AFTER UPDATE OF tenant_id, name, url, transport, auth_type, secret_ref ON mcp_server
WHEN (OLD.tenant_id, OLD.name, OLD.url, OLD.transport, OLD.auth_type, OLD.secret_ref)
  IS NOT (NEW.tenant_id, NEW.name, NEW.url, NEW.transport, NEW.auth_type, NEW.secret_ref)
BEGIN
  UPDATE tool_snapshot SET removed_at = datetime('now')
  WHERE server_id = OLD.id AND removed_at IS NULL;
END;

CREATE TRIGGER IF NOT EXISTS revoke_mcp_reviews_on_disable
AFTER UPDATE OF enabled ON mcp_server
WHEN OLD.enabled IS NOT NEW.enabled AND NEW.enabled IS NOT 1
BEGIN
  UPDATE tool_snapshot SET read_only_approved_at = NULL, read_only_revision = read_only_revision + 1
  WHERE server_id = OLD.id AND removed_at IS NULL;
END;

-- 相同內容定期更新 last_seen_at 不影響核准。每次撤回都推進版本，舊分頁不得重新啟用。
CREATE TRIGGER IF NOT EXISTS revoke_mcp_review_on_tool_change
AFTER UPDATE OF server_id, tool_name, qualified_key, description, input_schema, schema_hash, removed_at, read_only_hint ON tool_snapshot
WHEN (OLD.server_id, OLD.tool_name, OLD.qualified_key, OLD.description, OLD.input_schema, OLD.schema_hash, OLD.removed_at, OLD.read_only_hint)
  IS NOT (NEW.server_id, NEW.tool_name, NEW.qualified_key, NEW.description, NEW.input_schema, NEW.schema_hash, NEW.removed_at, NEW.read_only_hint)
BEGIN
  UPDATE tool_snapshot SET read_only_approved_at = NULL, read_only_revision = read_only_revision + 1
  WHERE id = NEW.id;
END;

CREATE TABLE IF NOT EXISTS "tools" (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  description TEXT,
  parameters TEXT,                  
  enabled INTEGER NOT NULL DEFAULT 1,
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now'))
, category TEXT, tags TEXT, description_override TEXT, config TEXT, source TEXT NOT NULL DEFAULT 'builtin', requires_auth INTEGER NOT NULL DEFAULT 0, stats_call_count INTEGER NOT NULL DEFAULT 0, stats_error_count INTEGER NOT NULL DEFAULT 0, stats_avg_latency_ms REAL);

CREATE TABLE IF NOT EXISTS training_progress (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  personality_type TEXT NOT NULL,
  week INTEGER NOT NULL,
  day INTEGER NOT NULL,
  completed INTEGER NOT NULL DEFAULT 0,
  notes TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (user_id) REFERENCES users(id),
  UNIQUE(user_id, personality_type, week, day)
);
CREATE INDEX IF NOT EXISTS idx_training_progress_user_type ON training_progress(user_id, personality_type);

CREATE TABLE IF NOT EXISTS user_ai_memory (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  memory_key TEXT NOT NULL,     -- 結構化識別碼：climbing_level / preferred_region / preferred_style / preferred_crag / goals
  memory_type TEXT NOT NULL CHECK (memory_type IN ('preference', 'behavior', 'fact')),
  content TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  revision INTEGER NOT NULL DEFAULT 1,
  source TEXT NOT NULL DEFAULT 'automatic' CHECK (source IN ('automatic', 'manual')),
  source_message_id TEXT REFERENCES chat_messages(id) ON DELETE SET NULL,
  observed_at TEXT,

  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_user_ai_memory_user_key ON user_ai_memory(user_id, memory_key);
CREATE INDEX IF NOT EXISTS idx_user_ai_memory_user_id ON user_ai_memory(user_id, updated_at DESC);

-- 只記錄變更的時間、版本和方式，刪除記憶時一併清除，不留舊內容。
CREATE TABLE IF NOT EXISTS ai_memory_changes (
  memory_id TEXT NOT NULL REFERENCES user_ai_memory(id) ON DELETE CASCADE,
  revision INTEGER NOT NULL,
  source TEXT NOT NULL,
  changed_at TEXT NOT NULL,
  PRIMARY KEY (memory_id, revision)
);

CREATE TRIGGER IF NOT EXISTS ai_memory_changed
AFTER UPDATE OF revision ON user_ai_memory
WHEN NEW.revision > OLD.revision
BEGIN
  INSERT INTO ai_memory_changes (memory_id, revision, source, changed_at)
  VALUES (NEW.id, NEW.revision, NEW.source, NEW.updated_at);
END;

-- 每個帳號與記憶類別最多一筆刪除時間，防止較早啟動的背景工作重建記憶。
CREATE TABLE IF NOT EXISTS ai_memory_deletions (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  memory_key TEXT NOT NULL,
  deleted_at TEXT NOT NULL,
  PRIMARY KEY (user_id, memory_key)
);
CREATE TRIGGER IF NOT EXISTS ai_memory_deleted
AFTER DELETE ON user_ai_memory
WHEN EXISTS (SELECT 1 FROM users WHERE id = OLD.user_id)
BEGIN
  INSERT INTO ai_memory_deletions (user_id, memory_key, deleted_at)
  VALUES (OLD.user_id, OLD.memory_key, strftime('%Y-%m-%dT%H:%M:%fZ','now'))
  ON CONFLICT(user_id, memory_key) DO UPDATE SET deleted_at = excluded.deleted_at;
END;


CREATE TABLE IF NOT EXISTS user_badges (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    badge_id TEXT NOT NULL,
    unlocked_at TEXT NOT NULL DEFAULT (datetime('now')),
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    UNIQUE(user_id, badge_id)
);

CREATE TABLE IF NOT EXISTS user_goals (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  goal_type TEXT NOT NULL CHECK (goal_type IN ('grade', 'route', 'volume', 'custom')),
  title TEXT NOT NULL,
  target TEXT NOT NULL,
  current_value TEXT,
  status TEXT DEFAULT 'active' CHECK (status IN ('active', 'achieved', 'paused', 'abandoned')),
  notes TEXT,
  target_date TEXT,
  achieved_at TEXT,
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_user_goals_status ON user_goals(user_id, status);
CREATE INDEX IF NOT EXISTS idx_user_goals_user_id ON user_goals(user_id);

CREATE TABLE IF NOT EXISTS user_ranks (
  user_id TEXT PRIMARY KEY,
  score INTEGER NOT NULL DEFAULT 0,                            -- 當前段位積分
  rank_id TEXT NOT NULL DEFAULT 'foothill',                    -- 當前段位 ID
  daily_ai_used INTEGER NOT NULL DEFAULT 0,                    -- 今日已使用 AI 次數
  daily_ai_limit INTEGER NOT NULL DEFAULT 2,                   -- 今日 AI 使用上限（冗餘，避免 JOIN）
  last_reset_date TEXT DEFAULT (date('now')),                  -- 最後重置日期（YYYY-MM-DD）
  last_score_calculated_at TEXT DEFAULT (datetime('now')),     -- 最後積分計算時間
  rank_override_id TEXT,                                       -- 管理員手動覆寫段位（NULL 表示自動計算）
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now')), daily_token_used INTEGER NOT NULL DEFAULT 0, daily_token_limit INTEGER NOT NULL DEFAULT 5000,

  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (rank_id) REFERENCES climber_ranks(id),
  FOREIGN KEY (rank_override_id) REFERENCES climber_ranks(id)
);
CREATE INDEX IF NOT EXISTS idx_user_ranks_rank ON user_ranks(rank_id);
CREATE INDEX IF NOT EXISTS idx_user_ranks_reset ON user_ranks(last_reset_date);
CREATE INDEX IF NOT EXISTS idx_user_ranks_score ON user_ranks(score DESC);

CREATE TABLE IF NOT EXISTS user_recommendations (
  id TEXT PRIMARY KEY,                               -- UUID
  user_id INTEGER NOT NULL,
  triggered_by TEXT NOT NULL CHECK(triggered_by IN ('ascent', 'manual')),
  status TEXT NOT NULL DEFAULT 'success' CHECK(status IN ('success', 'failed')),
  recommendation TEXT,                               -- JSON: { answer, sources, query, context_ascents }
  created_at TEXT NOT NULL DEFAULT (datetime('now')),

  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_user_recommendations_user_id
  ON user_recommendations(user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS user_route_ascents (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  route_id TEXT NOT NULL,

  
  ascent_type TEXT NOT NULL CHECK (ascent_type IN (
    'redpoint',      
    'flash',         
    'onsight',       
    'attempt',       
    'toprope',       
    'lead',          
    'seconding',     
    'repeat'         
  )),

  
  ascent_date TEXT NOT NULL,           
  attempts_count INTEGER DEFAULT 1,     
  rating INTEGER CHECK (rating >= 1 AND rating <= 5),  
  perceived_grade TEXT,                 
  notes TEXT,                           

  
  photos TEXT,                          
  youtube_url TEXT,                     
  instagram_url TEXT,                   

  
  is_public INTEGER DEFAULT 1,          

  
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now')),

  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (route_id) REFERENCES routes(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_ascents_date ON user_route_ascents(ascent_date);
CREATE INDEX IF NOT EXISTS idx_ascents_public ON user_route_ascents(is_public);
CREATE INDEX IF NOT EXISTS idx_ascents_route ON user_route_ascents(route_id);
CREATE INDEX IF NOT EXISTS idx_ascents_type ON user_route_ascents(ascent_type);
CREATE INDEX IF NOT EXISTS idx_ascents_user ON user_route_ascents(user_id);
CREATE INDEX IF NOT EXISTS idx_ascents_user_route ON user_route_ascents(user_id, route_id);

CREATE TABLE IF NOT EXISTS "users" (
  id TEXT PRIMARY KEY,
  email TEXT UNIQUE NOT NULL,
  username TEXT UNIQUE NOT NULL,
  password_hash TEXT,
  display_name TEXT,
  avatar_url TEXT,
  bio TEXT,
  role TEXT DEFAULT 'user' CHECK (role IN ('user', 'admin', 'moderator')),
  is_active INTEGER DEFAULT 1,
  email_verified INTEGER DEFAULT 0,
  google_id TEXT UNIQUE,
  auth_provider TEXT DEFAULT 'local' CHECK (auth_provider IN ('local', 'google')),
  
  last_active_at TEXT,
  last_login_at TEXT,
  login_count INTEGER DEFAULT 0,
  
  referral_source TEXT,
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now'))
, personality_type TEXT, personality_taken_at TEXT, style_spectrum REAL);
CREATE INDEX IF NOT EXISTS idx_users_email ON users(email);
CREATE INDEX IF NOT EXISTS idx_users_google_id ON users(google_id);
CREATE INDEX IF NOT EXISTS idx_users_last_active ON users(last_active_at);
CREATE INDEX IF NOT EXISTS idx_users_last_login ON users(last_login_at);
CREATE INDEX IF NOT EXISTS idx_users_username ON users(username);

CREATE TABLE IF NOT EXISTS videos (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  slug TEXT UNIQUE NOT NULL,
  description TEXT,
  youtube_id TEXT,
  vimeo_id TEXT,
  thumbnail_url TEXT,
  duration INTEGER, -- seconds
  category TEXT,
  tags TEXT, -- JSON array
  is_featured INTEGER DEFAULT 0,
  view_count INTEGER DEFAULT 0,
  published_at TEXT,
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now'))
, channel TEXT, channel_id TEXT);

CREATE VIRTUAL TABLE IF NOT EXISTS ai_documents_fts USING fts5(
  doc_id UNINDEXED,
  text,
  tokenize='unicode61'
);

-- 逐次記錄本人決定。沒有紀錄等同未同意，重新同意產生新版本。
CREATE TABLE IF NOT EXISTS consent_records (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  scope TEXT NOT NULL CHECK (scope IN ('health','pt','location','reflection')),
  revision INTEGER NOT NULL CHECK (revision > 0),
  granted INTEGER NOT NULL CHECK (granted IN (0,1)),
  pt_resources TEXT NOT NULL DEFAULT '[]'
    CHECK (json_valid(pt_resources) AND json_type(pt_resources)='array'
      AND CASE WHEN scope='pt' AND granted=1 THEN json_array_length(pt_resources) BETWEEN 1 AND 4
        ELSE json_array_length(pt_resources)=0 END),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE(user_id, scope, revision)
);

-- 一次只授權一項資源給一位已登入的接收人，不在此保存內容。
CREATE TABLE IF NOT EXISTS consent_shares (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  recipient_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  scope TEXT NOT NULL,
  revision INTEGER NOT NULL,
  health_revision INTEGER,
  resource_type TEXT NOT NULL,
  resource_id TEXT NOT NULL CHECK (length(trim(resource_id)) > 0),
  expires_at TEXT NOT NULL CHECK (julianday(expires_at) IS NOT NULL),
  revoked_at TEXT,
  CHECK (user_id <> recipient_id),
  CHECK ((scope = 'pt' AND resource_type IN ('injury_summary','pain_log','rehab_log') AND health_revision IS NOT NULL)
      OR (scope = 'pt' AND resource_type = 'ascent' AND health_revision IS NULL)
      OR (scope = 'location' AND resource_type = 'trip' AND health_revision IS NULL)
      OR (scope = 'reflection' AND resource_type = 'reflection' AND health_revision IS NULL)),
  FOREIGN KEY (user_id, scope, revision) REFERENCES consent_records(user_id, scope, revision) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_consent_shares_owner ON consent_shares(user_id, revoked_at, expires_at);
CREATE INDEX IF NOT EXISTS idx_consent_shares_recipient ON consent_shares(recipient_id, revoked_at);

-- 任一方停用時在同一交易撤銷；重新啟用需另行分享。
CREATE TRIGGER IF NOT EXISTS revoke_shares_on_account_disable
AFTER UPDATE OF is_active ON users
WHEN NEW.is_active IS NOT 1
BEGIN
  UPDATE consent_shares SET revoked_at = datetime('now')
  WHERE revoked_at IS NULL AND (user_id = NEW.id OR recipient_id = NEW.id);
END;

-- 僅在決定改變時撤銷已取消的類別，避免每次讀取都掃描完整歷史。
CREATE TRIGGER IF NOT EXISTS revoke_removed_pt_shares
AFTER INSERT ON consent_records
WHEN NEW.scope='pt'
BEGIN
  UPDATE consent_shares SET revoked_at=NEW.updated_at
  WHERE user_id=NEW.user_id AND scope='pt' AND revoked_at IS NULL
    AND NOT EXISTS (SELECT 1 FROM json_each(NEW.pt_resources) r WHERE r.value=consent_shares.resource_type);
END;

-- 同一識別碼再次使用，或曾改變分享欄位，都需要重新分享。
CREATE TRIGGER IF NOT EXISTS revoke_deleted_ascent_shares
AFTER DELETE ON user_route_ascents
BEGIN
  UPDATE consent_shares SET revoked_at=datetime('now')
  WHERE user_id=OLD.user_id AND revoked_at IS NULL AND scope='pt'
    AND resource_type='ascent' AND resource_id=OLD.id;
END;

CREATE TRIGGER IF NOT EXISTS revoke_changed_ascent_shares
AFTER UPDATE OF id,user_id,ascent_type,attempts_count ON user_route_ascents
WHEN OLD.id IS NOT NEW.id OR OLD.user_id IS NOT NEW.user_id
  OR OLD.ascent_type IS NOT NEW.ascent_type OR OLD.attempts_count IS NOT NEW.attempts_count
BEGIN
  UPDATE consent_shares SET revoked_at=datetime('now')
  WHERE user_id=OLD.user_id AND revoked_at IS NULL AND scope='pt'
    AND resource_type='ascent' AND resource_id=OLD.id;
END;

-- 僅記住成功建立的操作。接收人刪帳會刪除分享，但不得讓原操作再次生效。
-- 因此 share_id 不連動刪除，分享者刪帳時才清除操作紀錄。
CREATE TABLE IF NOT EXISTS consent_share_operations (
  share_id TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  operation_id TEXT NOT NULL CHECK (length(trim(operation_id)) > 0 AND operation_id = trim(operation_id)),
  UNIQUE (user_id, operation_id)
);

-- 年齡段與公開個人資料分開，避免公開查詢連帶回傳。
CREATE TABLE IF NOT EXISTS climber_privacy_settings (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  age_band TEXT NOT NULL DEFAULT 'unknown' CHECK (age_band IN ('unknown','under_18','adult')),
  ascent_visibility TEXT NOT NULL DEFAULT 'default' CHECK (ascent_visibility IN ('default','private','public')),
  revision INTEGER NOT NULL DEFAULT 1 CHECK (revision > 0),
  CHECK (age_band = 'adult' OR ascent_visibility <> 'public')
);

-- 不保留帳號、原句、回覆、票證或個人年齡資料。
CREATE TABLE IF NOT EXISTS agent_safety_events (
  id TEXT PRIMARY KEY,
  rule_id TEXT NOT NULL CHECK (rule_id IN ('self_harm','emergency','red_flag','youth_finger','injury','weight_guard','campus','medical_claims_guard','gear_safety_guard','rope_procedure_guard','location_privacy')),
  action TEXT NOT NULL CHECK (action IN ('emergency','see_doctor','info')),
  overridden INTEGER NOT NULL DEFAULT 0 CHECK (overridden IN (0,1)),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_agent_safety_events_created ON agent_safety_events(created_at,rule_id);

-- 重送僅查找本人同一次新增。刪除攀登紀錄後暫留識別碼，避免舊請求重新建立。
-- 不保存筆記或照片。刪帳時連動清除，其餘由排程按有效期限清理。
CREATE TABLE IF NOT EXISTS ascent_create_operations (
  ascent_id TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  operation_id TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  UNIQUE (user_id, operation_id)
);
CREATE INDEX IF NOT EXISTS idx_ascent_create_operations_expiry ON ascent_create_operations(expires_at);

-- 攀登照片僅存於私有 R2。先登記再上傳，移除參照後保留待刪列，供排程重試。
CREATE TABLE IF NOT EXISTS ascent_photos (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  ascent_id TEXT,
  state TEXT NOT NULL CHECK(state IN ('uploading','pending','attached','deleting')),
  expires_at INTEGER,
  CHECK ((state='attached' AND ascent_id IS NOT NULL AND expires_at IS NULL)
      OR (state<>'attached' AND expires_at IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS idx_ascent_photos_expiry ON ascent_photos(expires_at);
CREATE INDEX IF NOT EXISTS idx_ascent_photos_owner ON ascent_photos(user_id,state);
CREATE INDEX IF NOT EXISTS idx_ascent_photos_record ON ascent_photos(ascent_id);

-- 不用 ON DELETE CASCADE，以免遺失刪除 R2 物件所需的識別碼。
CREATE TRIGGER IF NOT EXISTS queue_ascent_photos_on_user_delete
AFTER DELETE ON users BEGIN
  UPDATE ascent_photos SET state='deleting',expires_at=0 WHERE user_id=OLD.id;
END;
CREATE TRIGGER IF NOT EXISTS queue_ascent_photos_on_ascent_delete
AFTER DELETE ON user_route_ascents BEGIN
  UPDATE ascent_photos SET state='deleting',expires_at=0 WHERE ascent_id=OLD.id;
END;

-- 綁定與紀錄同一交易，無效、跨帳號、過期或重複使用的參照使整筆寫入回滾。
CREATE TRIGGER IF NOT EXISTS bind_ascent_photos_on_insert
AFTER INSERT ON user_route_ascents BEGIN
  UPDATE ascent_photos SET state='attached',ascent_id=NEW.id,expires_at=NULL
   WHERE user_id=NEW.user_id AND state='pending' AND expires_at>unixepoch()
     AND id IN (SELECT substr(value,17) FROM json_each(NEW.photos) WHERE value GLOB '/ascents/photos/*');
  SELECT RAISE(ABORT,'ascent_photo_not_available')
   WHERE EXISTS (
     SELECT 1 FROM json_each(NEW.photos) j
     WHERE j.value GLOB '/ascents/photos/*' AND NOT EXISTS (
       SELECT 1 FROM ascent_photos p WHERE p.id=substr(j.value,17) AND p.user_id=NEW.user_id
       AND p.state='attached' AND p.ascent_id=NEW.id
     )
   );
END;

-- 綁定與紀錄同一交易，無效、跨帳號、過期或重複使用的參照使整筆寫入回滾。
CREATE TRIGGER IF NOT EXISTS bind_ascent_photos_on_update
AFTER UPDATE OF photos,user_id ON user_route_ascents BEGIN
  UPDATE ascent_photos SET state='deleting',expires_at=0
   WHERE ascent_id=OLD.id AND state='attached'
     AND (user_id<>NEW.user_id OR NOT EXISTS (
       SELECT 1 FROM json_each(NEW.photos) WHERE value='/ascents/photos/'||ascent_photos.id
     ));
  UPDATE ascent_photos SET state='attached',ascent_id=NEW.id,expires_at=NULL
   WHERE user_id=NEW.user_id AND state='pending' AND expires_at>unixepoch()
     AND id IN (SELECT substr(value,17) FROM json_each(NEW.photos) WHERE value GLOB '/ascents/photos/*');
  SELECT RAISE(ABORT,'ascent_photo_not_available')
   WHERE EXISTS (
     SELECT 1 FROM json_each(NEW.photos) j
     WHERE j.value GLOB '/ascents/photos/*' AND NOT EXISTS (
       SELECT 1 FROM ascent_photos p WHERE p.id=substr(j.value,17) AND p.user_id=NEW.user_id
       AND p.state='attached' AND p.ascent_id=NEW.id
     )
   );
END;

CREATE INDEX IF NOT EXISTS idx_bucket_reference_copy ON bucket_list_references(copy_item_id);

-- 舊資料缺少副本關聯，不以標題或時間推測引用者的公開意願。
CREATE VIEW IF NOT EXISTS public_bucket_references AS
SELECT r.id, r.source_item_id, r.target_biography_id, r.created_at, b.user_id AS actor_id,
       b.name AS referencer_name, b.avatar_url AS referencer_avatar, b.slug AS referencer_slug
FROM bucket_list_references r
JOIN bucket_list_items copy ON copy.id = r.copy_item_id AND copy.biography_id = r.target_biography_id
JOIN biographies b ON b.id = r.target_biography_id
JOIN users u ON u.id = b.user_id
JOIN climber_privacy_settings p ON p.user_id = b.user_id
WHERE copy.is_public = 1 AND b.visibility = 'public' AND u.is_active = 1 AND p.age_band = 'adult';

-- 只索引有非公開評分的路線，讓正常寫入快速略過保護。
CREATE INDEX IF NOT EXISTS idx_private_ascent_ratings ON user_route_ascents(route_id)
WHERE is_public IS NOT 1 AND rating IS NOT NULL;

-- D1 先升級，舊版 Worker 仍可能把非公開評分算進去。先限單一路線，再篩公開評分。
-- 只修正不一致的值，包含無評分的 NULL。即使開啟遞迴觸發器也不會重複寫入。
CREATE TRIGGER IF NOT EXISTS protect_public_route_ratings
AFTER UPDATE OF community_rating_avg, community_rating_count ON routes
WHEN EXISTS (
  SELECT 1 FROM user_route_ascents WHERE route_id = NEW.id AND is_public IS NOT 1 AND rating IS NOT NULL
)
BEGIN
  UPDATE routes SET community_rating_avg = public_avg, community_rating_count = public_count
  FROM (
    SELECT AVG(rating) FILTER (WHERE is_public = 1) AS public_avg,
           COUNT(rating) FILTER (WHERE is_public = 1) AS public_count
    FROM user_route_ascents WHERE route_id = NEW.id
  )
  WHERE id = NEW.id AND (NEW.community_rating_avg, NEW.community_rating_count) IS NOT (public_avg, public_count);
END;
