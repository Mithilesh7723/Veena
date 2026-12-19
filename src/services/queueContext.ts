import type { Track } from '@/types/music';
import { sameRecording } from './recordingIdentity';

export function keepForNewSong(queue: Track[], index: number, chosen: Track) {
  return queue.filter((track, i) => i <= index ||
    ((track.queueOrigin === 'added' || track.queueOrigin === 'play_next') &&
      track.id !== chosen.id && !sameRecording(track, chosen)));
}
