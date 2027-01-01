import { Dashboard } from '../components/Dashboard'
import { VoiceSession } from '../components/VoiceSession'
import { useImmersive, useShell } from '../components/shell/ShellContext'

/** /talk: today's free-talk topic picker and voice session, unchanged. */
export default function TalkPage() {
  const { user, talkTopic, setTalkTopic } = useShell()
  useImmersive(Boolean(talkTopic))
  if (talkTopic) {
    return <VoiceSession key={talkTopic.id} user={user} topic={talkTopic} onEndSession={() => setTalkTopic(null)} />
  }
  return <Dashboard user={user} onSelectTopic={setTalkTopic} />
}
