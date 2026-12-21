import {getAllLikedTracks,getAllOfflineTracks,getAllPlaylists,getHistory} from '../offlineStorage';
import {getRecentlyPlayed} from '../recommendationEngine';
import {onRepeat} from '../onRepeat';
import {choose,type PickMusic} from './collection';
export async function loadCollection(p:PickMusic,exclude:string[],personal:boolean){
  const needs=(...sources:string[])=>sources.includes(p.source);
  const [liked,offline,lists,history,recent]=await Promise.all([
    needs('liked','library','repeat')?getAllLikedTracks():[],
    needs('downloads','library')?getAllOfflineTracks():[],
    needs('playlist','playlists','library')?getAllPlaylists():[],
    personal||needs('repeat')||p.order==='forgotten'||p.order==='favorite'?getHistory(1000):[],
    needs('recent')?getRecentlyPlayed(30):[]
  ]);
  const tracks=needs('repeat')?onRepeat(history,new Set(liked.map(t=>t.id))):[...liked,...offline,...recent];
  return choose(p,tracks,lists,history,exclude);
}
