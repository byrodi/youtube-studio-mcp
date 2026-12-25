import { youtube, type youtube_v3 } from "@googleapis/youtube";
import {
  youtubeAnalytics,
  type youtubeAnalytics_v2,
} from "@googleapis/youtubeanalytics";
import { credentials, type Profile } from "../auth/store.ts";
import { googleClient } from "../auth/oauth.ts";

export interface YouTubeClients {
  data: DataApi;
  analytics: AnalyticsApi;
}
export type DataApi = youtube_v3.Youtube;
export type AnalyticsApi = youtubeAnalytics_v2.Youtubeanalytics;

export function buildClients(profile?: Profile): YouTubeClients {
  return {
    get data() {
      return youtube({
        version: "v3",
        auth: googleClient(credentials(profile)),
        timeout: 60000,
        redirect: "error",
      });
    },
    get analytics() {
      return youtubeAnalytics({
        version: "v2",
        auth: googleClient(credentials(profile)),
        timeout: 60000,
        redirect: "error",
      });
    },
  };
}
