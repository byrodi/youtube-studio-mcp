# YouTube API coverage

93 mapped methods, 6 explicit exclusions. This inventory measures route coverage. It does not imply live verification of every operation or feature parity with the Studio website. Access depends on Google permissions, eligibility and quotas. Partner delegation parameters are excluded.

Use `describe_operation` for the available parameters and request fields. Live chat streaming returns one short server stream per call. Continue with the last page token. For large reports use `download_report` with the job and report IDs.

[Google retirement notice for comments.markAsSpam](https://developers.google.com/youtube/data/revision_history) · [Run the comparison](../scripts/coverage.mjs) with `npm run api:check`. To review catalog changes run `node scripts/coverage.mjs --write` locally and inspect the diff before committing. Runtime tools use the checked-in table only.

## [YouTube Data API v3](https://youtube.googleapis.com/$discovery/rest?version=v3)

| Method | Minimum access | Entry point or exclusion |
| --- | --- | --- |
| abuseReports.insert | full | `channel_operation` |
| activities.list | read | `channel_operation` |
| captions.delete | full | `channel_operation` |
| captions.download | full | `download_caption` |
| captions.insert | full | `upload_caption` |
| captions.list | full | `channel_operation` |
| captions.update | full | `update_caption` |
| channelBanners.insert | full | `set_channel_art` |
| channelSections.delete | full | `channel_operation` |
| channelSections.insert | full | `channel_operation` |
| channelSections.list | read | `channel_operation` |
| channelSections.update | full | `channel_operation` |
| channels.list | read | `channel_operation` |
| channels.update | full | `channel_operation` |
| commentThreads.insert | full | `channel_operation` |
| commentThreads.list | full | `channel_operation` |
| comments.delete | full | `delete_comment` |
| comments.insert | full | `channel_operation` |
| comments.list | full | `channel_operation` |
| comments.markAsSpam | — | Retired by Google. Use moderate_comment. |
| comments.setModerationStatus | full | `moderate_comment` |
| comments.update | full | `channel_operation` |
| i18nLanguages.list | read | `channel_operation` |
| i18nRegions.list | read | `channel_operation` |
| liveBroadcasts.bind | full | `channel_operation` |
| liveBroadcasts.delete | full | `channel_operation` |
| liveBroadcasts.insert | full | `channel_operation` |
| liveBroadcasts.insertCuepoint | full | `channel_operation` |
| liveBroadcasts.list | read | `channel_operation` |
| liveBroadcasts.transition | full | `channel_operation` |
| liveBroadcasts.update | full | `channel_operation` |
| liveChatBans.delete | full | `channel_operation` |
| liveChatBans.insert | full | `channel_operation` |
| liveChatMessages.delete | full | `channel_operation` |
| liveChatMessages.insert | full | `channel_operation` |
| liveChatMessages.list | read | `channel_operation` |
| liveChatMessages.streamList | read | `channel_operation` |
| liveChatMessages.transition | full | `channel_operation` |
| liveChatModerators.delete | full | `channel_operation` |
| liveChatModerators.insert | full | `channel_operation` |
| liveChatModerators.list | read | `channel_operation` |
| liveStreams.delete | full | `channel_operation` |
| liveStreams.insert | full | `channel_operation` |
| liveStreams.list | read | `channel_operation` |
| liveStreams.update | full | `channel_operation` |
| members.list | full | `channel_operation` |
| membershipsLevels.list | full | `channel_operation` |
| playlistImages.delete | full | `channel_operation` |
| playlistImages.insert | full | `set_playlist_image` |
| playlistImages.list | read | `channel_operation` |
| playlistImages.update | full | `set_playlist_image` |
| playlistItems.delete | full | `manage_playlist_items` |
| playlistItems.insert | full | `channel_operation` |
| playlistItems.list | read | `channel_operation` |
| playlistItems.update | full | `channel_operation` |
| playlists.delete | full | `channel_operation` |
| playlists.insert | full | `channel_operation` |
| playlists.list | read | `channel_operation` |
| playlists.update | full | `channel_operation` |
| search.list | read | `channel_operation` |
| subscriptions.delete | full | `channel_operation` |
| subscriptions.insert | full | `channel_operation` |
| subscriptions.list | read | `channel_operation` |
| superChatEvents.list | read | `channel_operation` |
| tests.insert | — | Internal test resource without a documented creator workflow. |
| thirdPartyLinks.delete | — | No creator OAuth scopes listed. Linking tokens are outside this server’s trust boundary. |
| thirdPartyLinks.insert | — | No creator OAuth scopes listed. Linking tokens are outside this server’s trust boundary. |
| thirdPartyLinks.list | — | No creator OAuth scopes listed. Linking tokens are outside this server’s trust boundary. |
| thirdPartyLinks.update | — | No creator OAuth scopes listed. Linking tokens are outside this server’s trust boundary. |
| thumbnails.set | publish | `set_video_thumbnail` |
| videoAbuseReportReasons.list | read | `channel_operation` |
| videoCategories.list | read | `channel_operation` |
| videoTrainability.get | read | `channel_operation` |
| videos.batchGetStats | read | `channel_operation` |
| videos.delete | full | `delete_video` |
| videos.getRating | read | `channel_operation` |
| videos.insert | publish | `upload_video` |
| videos.list | read | `channel_operation` |
| videos.rate | full | `channel_operation` |
| videos.reportAbuse | full | `channel_operation` |
| videos.update | full | `channel_operation` |
| watermarks.set | full | `set_channel_art` |
| watermarks.unset | full | `channel_operation` |

## [YouTube Analytics API v2](https://youtubeanalytics.googleapis.com/$discovery/rest?version=v2)

| Method | Minimum access | Entry point or exclusion |
| --- | --- | --- |
| analytics.groupItems.delete | full | `channel_operation` |
| analytics.groupItems.insert | full | `channel_operation` |
| analytics.groupItems.list | read | `channel_operation` |
| analytics.groups.delete | full | `channel_operation` |
| analytics.groups.insert | full | `channel_operation` |
| analytics.groups.list | read | `channel_operation` |
| analytics.groups.update | full | `channel_operation` |
| analytics.reports.query | read | `channel_operation` |

## [YouTube Reporting API v1](https://youtubereporting.googleapis.com/$discovery/rest?version=v1)

| Method | Minimum access | Entry point or exclusion |
| --- | --- | --- |
| reporting.jobs.create | full | `channel_operation` |
| reporting.jobs.delete | full | `channel_operation` |
| reporting.jobs.get | read | `channel_operation` |
| reporting.jobs.list | read | `channel_operation` |
| reporting.jobs.reports.get | read | `channel_operation` |
| reporting.jobs.reports.list | read | `channel_operation` |
| reporting.media.download | read | `download_report` |
| reporting.reportTypes.list | read | `channel_operation` |
