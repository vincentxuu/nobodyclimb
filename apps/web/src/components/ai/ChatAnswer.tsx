'use client'

import { defaultRehypePlugins } from 'streamdown'
import { MessageResponse } from '@/components/ai-elements/message'
import { dedupeRouteVideos, RouteVideoIcon, rehypeRouteVideos } from './RouteVideo'

const videoPlugins = [...Object.values(defaultRehypePlugins), rehypeRouteVideos]
const videoComponents = {
  'route-video-icon': ({ route }: Record<string, unknown>) => (
    <RouteVideoIcon route={typeof route === 'string' ? route : undefined} />
  ),
}

export default function ChatAnswer({ text }: { text: string }) {
  return (
    <MessageResponse rehypePlugins={videoPlugins} components={videoComponents}>
      {dedupeRouteVideos(text)}
    </MessageResponse>
  )
}
