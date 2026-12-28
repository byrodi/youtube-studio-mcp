# YouTube API coverage

93 mapped Discovery methods, 6 explicit exclusions. There are also five documented pilot methods outside Discovery for a total of 98 callable operations. All methods use the same permission checks in their named tool and in `execute_operation`. This inventory measures route coverage. It does not imply live verification of every operation or feature parity with the Studio website. Access depends on Google permissions, eligibility and quotas. Partner delegation parameters are excluded.

Use `describe_operation` for the available parameters and request fields. Live chat streaming returns one short server stream per call. Continue with the last page token. For large reports use `download_report` with the job and report IDs.

[Google retirement notice for comments.markAsSpam](https://developers.google.com/youtube/data/revision_history) · [Run the comparison](../scripts/coverage.mjs) with `npm run api:check`. To review catalog changes run `node scripts/coverage.mjs --write` locally and inspect the diff before committing. Runtime tools use the checked-in table only.

## [Posts pilot](https://developers.google.com/youtube/data/reference/rest/v3/posts)

Requires an approved Google Cloud project. Post comment threads can be queried with `postId`. Posts publish immediately.

| Method | Minimum access | Entry point |
| --- | --- | --- |
| posts.list | read | `list_posts` |
| posts.insert | full | `create_post` |
| posts.update | full | `update_post` |
| posts.delete | full | `delete_post` |
| posts.imageUpload | full | `upload_post_image` |

## [YouTube Data API v3](https://youtube.googleapis.com/$discovery/rest?version=v3)

| Method | Minimum access | Entry point or exclusion |
| --- | --- | --- |
| abuseReports.insert | full | `report_abuse` |
| activities.list | read | `list_activities` |
| captions.delete | full | `delete_caption` |
| captions.download | full | `download_caption` |
| captions.insert | full | `upload_caption` |
| captions.list | full | `list_captions` |
| captions.update | full | `update_caption` |
| channelBanners.insert | full | `set_channel_banner` |
| channelSections.delete | full | `delete_channel_section` |
| channelSections.insert | full | `create_channel_section` |
| channelSections.list | read | `list_channel_sections` |
| channelSections.update | full | `update_channel_section` |
| channels.list | read | `get_channel` |
| channels.update | full | `update_channel` |
| commentThreads.insert | full | `create_comment` |
| commentThreads.list | full | `list_comment_threads` |
| comments.delete | full | `delete_comment` |
| comments.insert | full | `reply_to_comment` |
| comments.list | full | `list_comments` |
| comments.markAsSpam | — | Retired by Google. Use moderate_comment. |
| comments.setModerationStatus | full | `moderate_comment` |
| comments.update | full | `update_comment` |
| i18nLanguages.list | read | `list_languages` |
| i18nRegions.list | read | `list_regions` |
| liveBroadcasts.bind | full | `bind_broadcast` |
| liveBroadcasts.delete | full | `delete_broadcast` |
| liveBroadcasts.insert | full | `create_broadcast` |
| liveBroadcasts.insertCuepoint | full | `insert_cuepoint` |
| liveBroadcasts.list | read | `list_broadcasts` |
| liveBroadcasts.transition | full | `transition_broadcast` |
| liveBroadcasts.update | full | `update_broadcast` |
| liveChatBans.delete | full | `unban_chat_user` |
| liveChatBans.insert | full | `ban_chat_user` |
| liveChatMessages.delete | full | `delete_chat_message` |
| liveChatMessages.insert | full | `send_chat_message` |
| liveChatMessages.list | read | `list_chat_messages` |
| liveChatMessages.streamList | read | `stream_chat_messages` |
| liveChatMessages.transition | full | `transition_chat_message` |
| liveChatModerators.delete | full | `remove_chat_moderator` |
| liveChatModerators.insert | full | `add_chat_moderator` |
| liveChatModerators.list | read | `list_chat_moderators` |
| liveStreams.delete | full | `delete_stream` |
| liveStreams.insert | full | `create_stream` |
| liveStreams.list | read | `list_streams` |
| liveStreams.update | full | `update_stream` |
| members.list | full | `list_members` |
| membershipsLevels.list | full | `list_membership_levels` |
| playlistImages.delete | full | `delete_playlist_image` |
| playlistImages.insert | full | `upload_playlist_image` |
| playlistImages.list | read | `list_playlist_images` |
| playlistImages.update | full | `update_playlist_image` |
| playlistItems.delete | full | `delete_playlist_item` |
| playlistItems.insert | full | `add_playlist_item` |
| playlistItems.list | read | `list_playlist_items` |
| playlistItems.update | full | `update_playlist_item` |
| playlists.delete | full | `delete_playlist` |
| playlists.insert | full | `create_playlist` |
| playlists.list | read | `list_playlists` |
| playlists.update | full | `update_playlist` |
| search.list | read | `search_youtube` |
| subscriptions.delete | full | `unsubscribe` |
| subscriptions.insert | full | `subscribe` |
| subscriptions.list | read | `list_subscriptions` |
| superChatEvents.list | read | `list_super_chats` |
| tests.insert | — | Internal test resource without a documented creator workflow. |
| thirdPartyLinks.delete | — | No creator OAuth scopes listed. Linking tokens are outside this server’s trust boundary. |
| thirdPartyLinks.insert | — | No creator OAuth scopes listed. Linking tokens are outside this server’s trust boundary. |
| thirdPartyLinks.list | — | No creator OAuth scopes listed. Linking tokens are outside this server’s trust boundary. |
| thirdPartyLinks.update | — | No creator OAuth scopes listed. Linking tokens are outside this server’s trust boundary. |
| thumbnails.set | publish | `set_thumbnail` |
| videoAbuseReportReasons.list | read | `list_report_reasons` |
| videoCategories.list | read | `list_video_categories` |
| videoTrainability.get | read | `get_video_trainability` |
| videos.batchGetStats | read | `get_video_stats` |
| videos.delete | full | `delete_video` |
| videos.getRating | read | `get_video_rating` |
| videos.insert | publish | `upload_video` |
| videos.list | read | `get_video` |
| videos.rate | full | `rate_video` |
| videos.reportAbuse | full | `report_video` |
| videos.update | full | `update_video` |
| watermarks.set | full | `set_watermark` |
| watermarks.unset | full | `remove_watermark` |

## [YouTube Analytics API v2](https://youtubeanalytics.googleapis.com/$discovery/rest?version=v2)

| Method | Minimum access | Entry point or exclusion |
| --- | --- | --- |
| analytics.groupItems.delete | full | `delete_group_item` |
| analytics.groupItems.insert | full | `add_group_item` |
| analytics.groupItems.list | read | `list_group_items` |
| analytics.groups.delete | full | `delete_group` |
| analytics.groups.insert | full | `create_group` |
| analytics.groups.list | read | `list_groups` |
| analytics.groups.update | full | `update_group` |
| analytics.reports.query | read | `query_analytics` |

## [YouTube Reporting API v1](https://youtubereporting.googleapis.com/$discovery/rest?version=v1)

| Method | Minimum access | Entry point or exclusion |
| --- | --- | --- |
| reporting.jobs.create | full | `create_reporting_job` |
| reporting.jobs.delete | full | `delete_reporting_job` |
| reporting.jobs.get | read | `get_reporting_job` |
| reporting.jobs.list | read | `list_reporting_jobs` |
| reporting.jobs.reports.get | read | `get_report` |
| reporting.jobs.reports.list | read | `list_reports` |
| reporting.media.download | read | `download_report` |
| reporting.reportTypes.list | read | `list_report_types` |
