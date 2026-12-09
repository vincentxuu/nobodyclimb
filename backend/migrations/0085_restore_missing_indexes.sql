-- Migration: 0085_restore_missing_indexes
-- Description: 補建 production 缺少的索引。
--
-- 這些索引都定義在既有的 migration 中（例如 0037、0038），但 production 曾用
-- scripts/crag-data/backup-d1-sql.sh 的備份還原，該腳本只匯出 CREATE TABLE、不含索引，
-- 而 d1_migrations 的紀錄被一起還原，所以重跑 migration 也不會補建。
-- 全部使用 IF NOT EXISTS，在已有索引的資料庫（preview、本機）上執行不會有任何變更。

-- areas
CREATE INDEX IF NOT EXISTS idx_areas_crag_id ON areas(crag_id);
-- biographies
CREATE INDEX IF NOT EXISTS idx_biographies_anonymous ON biographies(is_anonymous);
CREATE INDEX IF NOT EXISTS idx_biographies_featured ON biographies(is_featured) WHERE is_featured = 1;
CREATE INDEX IF NOT EXISTS idx_biographies_guest_session ON biographies(guest_session_id);
CREATE INDEX IF NOT EXISTS idx_biographies_slug ON biographies(slug);
CREATE INDEX IF NOT EXISTS idx_biographies_user ON biographies(user_id);
CREATE INDEX IF NOT EXISTS idx_biographies_visibility ON biographies(visibility) WHERE visibility = 'public';
-- biography_core_stories
CREATE INDEX IF NOT EXISTS idx_core_stories_biography ON biography_core_stories(biography_id);
CREATE INDEX IF NOT EXISTS idx_core_stories_popular ON biography_core_stories(like_count DESC);
CREATE INDEX IF NOT EXISTS idx_core_stories_question ON biography_core_stories(question_id);
-- biography_one_liners
CREATE INDEX IF NOT EXISTS idx_one_liners_biography ON biography_one_liners(biography_id);
CREATE INDEX IF NOT EXISTS idx_one_liners_featured ON biography_one_liners(is_featured) WHERE is_featured = 1;
CREATE INDEX IF NOT EXISTS idx_one_liners_hidden ON biography_one_liners(is_hidden) WHERE is_hidden = 1;
CREATE INDEX IF NOT EXISTS idx_one_liners_popular ON biography_one_liners(like_count DESC);
-- biography_stories
CREATE INDEX IF NOT EXISTS idx_stories_biography ON biography_stories(biography_id);
CREATE INDEX IF NOT EXISTS idx_stories_category ON biography_stories(category_id);
CREATE INDEX IF NOT EXISTS idx_stories_featured ON biography_stories(is_featured) WHERE is_featured = 1;
CREATE INDEX IF NOT EXISTS idx_stories_hidden ON biography_stories(is_hidden) WHERE is_hidden = 1;
CREATE INDEX IF NOT EXISTS idx_stories_popular ON biography_stories(like_count DESC);
-- bucket_list_items
CREATE INDEX IF NOT EXISTS idx_bucket_list_route ON bucket_list_items(route_id);
-- choice_answers
CREATE INDEX IF NOT EXISTS idx_choice_answers_biography ON choice_answers(biography_id);
CREATE INDEX IF NOT EXISTS idx_choice_answers_option ON choice_answers(option_id);
-- choice_options
CREATE INDEX IF NOT EXISTS idx_choice_options_question ON choice_options(question_id);
-- comments
CREATE INDEX IF NOT EXISTS idx_comments_created ON comments(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_comments_entity ON comments(entity_type, entity_id);
CREATE INDEX IF NOT EXISTS idx_comments_parent ON comments(parent_id);
CREATE INDEX IF NOT EXISTS idx_comments_user ON comments(user_id);
-- content_claims
CREATE INDEX IF NOT EXISTS idx_content_claims_session ON content_claims(guest_session_id);
CREATE INDEX IF NOT EXISTS idx_content_claims_user ON content_claims(user_id);
-- content_reactions
CREATE INDEX IF NOT EXISTS idx_reactions_content ON content_reactions(content_type, content_id);
CREATE INDEX IF NOT EXISTS idx_reactions_type ON content_reactions(reaction_type);
CREATE INDEX IF NOT EXISTS idx_reactions_user ON content_reactions(user_id);
-- core_story_questions
CREATE INDEX IF NOT EXISTS idx_core_story_questions_order ON core_story_questions(display_order);
-- guest_sessions
CREATE INDEX IF NOT EXISTS idx_guest_sessions_claimed ON guest_sessions(claimed_by_user_id);
CREATE INDEX IF NOT EXISTS idx_guest_sessions_email ON guest_sessions(contact_email);
-- gyms
CREATE INDEX IF NOT EXISTS idx_gyms_district ON gyms(district);
-- likes
CREATE INDEX IF NOT EXISTS idx_likes_created ON likes(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_likes_entity ON likes(entity_type, entity_id);
CREATE INDEX IF NOT EXISTS idx_likes_user ON likes(user_id);
-- notifications
CREATE INDEX IF NOT EXISTS idx_notifications_created ON notifications(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_notifications_type ON notifications(type);
CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(user_id);
CREATE INDEX IF NOT EXISTS idx_notifications_user_unread ON notifications(user_id, is_read) WHERE is_read = 0;
-- one_liner_questions
CREATE INDEX IF NOT EXISTS idx_one_liner_questions_active ON one_liner_questions(is_active) WHERE is_active = 1;
CREATE INDEX IF NOT EXISTS idx_one_liner_questions_core ON one_liner_questions(is_core) WHERE is_core = 1;
CREATE INDEX IF NOT EXISTS idx_one_liner_questions_order ON one_liner_questions(display_order);
-- route_stories
CREATE INDEX IF NOT EXISTS idx_route_stories_created ON route_stories(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_route_stories_featured ON route_stories(is_featured);
CREATE INDEX IF NOT EXISTS idx_route_stories_route ON route_stories(route_id);
CREATE INDEX IF NOT EXISTS idx_route_stories_type ON route_stories(story_type);
CREATE INDEX IF NOT EXISTS idx_route_stories_user ON route_stories(user_id);
CREATE INDEX IF NOT EXISTS idx_route_stories_visibility ON route_stories(visibility);
-- route_videos
CREATE INDEX IF NOT EXISTS idx_route_videos_route ON route_videos(route_id);
CREATE INDEX IF NOT EXISTS idx_route_videos_video ON route_videos(video_id);
-- routes
CREATE INDEX IF NOT EXISTS idx_routes_area_id ON routes(area_id);
CREATE INDEX IF NOT EXISTS idx_routes_sector_id ON routes(sector_id);
-- sectors
CREATE INDEX IF NOT EXISTS idx_sectors_area_id ON sectors(area_id);
-- story_categories
CREATE INDEX IF NOT EXISTS idx_story_categories_active ON story_categories(is_active) WHERE is_active = 1;
CREATE INDEX IF NOT EXISTS idx_story_categories_order ON story_categories(display_order);
-- story_prompts
CREATE INDEX IF NOT EXISTS idx_story_prompts_biography ON story_prompts(biography_id);
CREATE INDEX IF NOT EXISTS idx_story_prompts_category ON story_prompts(category);
CREATE INDEX IF NOT EXISTS idx_story_prompts_prompted ON story_prompts(prompted_at);
CREATE INDEX IF NOT EXISTS idx_story_prompts_question ON story_prompts(question_id);
CREATE INDEX IF NOT EXISTS idx_story_prompts_user ON story_prompts(user_id);
-- story_questions
CREATE INDEX IF NOT EXISTS idx_story_questions_active ON story_questions(is_active) WHERE is_active = 1;
CREATE INDEX IF NOT EXISTS idx_story_questions_category ON story_questions(category_id);
CREATE INDEX IF NOT EXISTS idx_story_questions_difficulty ON story_questions(difficulty);
CREATE INDEX IF NOT EXISTS idx_story_questions_order ON story_questions(display_order);
-- user_route_ascents
CREATE INDEX IF NOT EXISTS idx_ascents_date ON user_route_ascents(ascent_date);
CREATE INDEX IF NOT EXISTS idx_ascents_public ON user_route_ascents(is_public);
CREATE INDEX IF NOT EXISTS idx_ascents_route ON user_route_ascents(route_id);
CREATE INDEX IF NOT EXISTS idx_ascents_type ON user_route_ascents(ascent_type);
CREATE INDEX IF NOT EXISTS idx_ascents_user ON user_route_ascents(user_id);
CREATE INDEX IF NOT EXISTS idx_ascents_user_route ON user_route_ascents(user_id, route_id);
-- users
CREATE INDEX IF NOT EXISTS idx_users_email ON users(email);
CREATE INDEX IF NOT EXISTS idx_users_google_id ON users(google_id);
CREATE INDEX IF NOT EXISTS idx_users_last_active ON users(last_active_at);
CREATE INDEX IF NOT EXISTS idx_users_last_login ON users(last_login_at);
CREATE INDEX IF NOT EXISTS idx_users_username ON users(username);
