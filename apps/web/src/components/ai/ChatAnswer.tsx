'use client'

import type { AISource } from '@nobodyclimb/types'
import { MountainSnow } from 'lucide-react'
import { useMemo } from 'react'
import { defaultRehypePlugins } from 'streamdown'
import { MessageResponse } from '@/components/ai-elements/message'
import { RouteSummary, routeSummaryPlugin } from './RouteSummary'
import { dedupeRouteVideos, RouteVideoIcon, rehypeRouteVideos } from './RouteVideo'

const videoPlugins = [...Object.values(defaultRehypePlugins), rehypeRouteVideos]
const videoComponents = {
  'route-summary': RouteSummary,
  'route-mountain-icon': () => (
    <MountainSnow aria-hidden="true" className="mr-1 inline-block size-4 align-text-bottom" />
  ),
  'route-video-icon': ({ route }: Record<string, unknown>) => (
    <RouteVideoIcon route={typeof route === 'string' ? route : undefined} />
  ),
}

export default function ChatAnswer({ text, sources }: { text: string; sources?: AISource[] }) {
  const plugins = useMemo(
    () =>
      sources?.some((s) => s.route_details)
        ? [...videoPlugins, routeSummaryPlugin(sources)]
        : videoPlugins,
    [sources]
  )

  return (
    <MessageResponse rehypePlugins={plugins} components={videoComponents}>
      {dedupeRouteVideos(text)}
    </MessageResponse>
  )
}
