import { createLazyVideo } from "@videojs/react/media/lazy/create"
import { hlsjsVideo } from "@videojs/react/media/lazy/hlsjs-video"
import { nativeHlsVideo } from "@videojs/react/media/lazy/native-hls-video"
import { video } from "@videojs/react/media/lazy/video"
import { vimeoVideo } from "@videojs/react/media/lazy/vimeo-video"
import { wistiaVideo } from "@videojs/react/media/lazy/wistia-video"
import { youtubeVideo } from "@videojs/react/media/lazy/youtube-video"

import { videoProvider } from "@/lib/markx/video"

/**
 * Picks the Video.js component for a source and downloads only its code. Keep
 * the list in step with `videoProvider`.
 */
export const LazyVideo = createLazyVideo([
  video,
  nativeHlsVideo,
  hlsjsVideo,
  youtubeVideo,
  vimeoVideo,
  wistiaVideo,
  {
    match: ({ src }) => videoProvider(src) === "twitch",
    source: true,
    load: () =>
      import("@videojs/react/media/twitch-video").then((m) => m.TwitchVideo),
  },
])
