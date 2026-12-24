import { useState } from 'react'
import { LockKeyhole, Pause, Play } from 'lucide-react'
import { displaySize, displayTime, type Track } from '../shared/audio'
import { PrivateDetails, type UpdateTrack } from './TrackDetails'
import { StarButton, type ToggleFavorite } from './Notebook'
import { artwork, defaultArt } from './CoverPhoto'
import { artistSong, type Playback, type Song } from './usePlayback'

function PlaySong({song,player}:{song:Song,player:Playback}) {
  const playing=player.song?.audio===song.audio && player.playing
  return <button className="icon play-song" aria-label={(playing?'Pause ':'Play ')+song.title}
    onClick={()=>playing?player.pause():player.open(song)}>
    {playing?<Pause/>:<Play/>}
  </button>
}

export type SongActions=(song:Song)=>import('react').ReactNode
export function SharedRecordings({songs,player,saved=false,actions}:{actions?:SongActions,songs:Song[],player:Playback,saved?:boolean}) {
  return <section className="recordings" aria-label={saved?'Saved recordings':'Shared recordings'}>
    {songs.map(song=><article key={song.audio}>
      <div className="recording-row">
        <button className="recording" aria-label={saved?song.title:undefined} onClick={()=>player.open(song)}>
          <img className="artwork" src={song.cover??defaultArt} alt="" loading="lazy"/>
          <span className="track-info">{song.savedLabel?<><strong>{song.savedLabel.title}</strong>
            <small>{song.savedLabel.version}</small></>:<strong>{song.title}</strong>}</span>
        </button>
        {actions?.(song)}
        <PlaySong song={song} player={player}/>
      </div>
    </article>)}
  </section>
}

export function Recordings({tracks,updated,player,toggle,hideFeedback=false}:{
  tracks:Track[],updated:UpdateTrack,player:Playback,toggle:ToggleFavorite,hideFeedback?:boolean
}) {
  const [selected,select]=useState('')
  return <section className="recordings" aria-label="Private recordings">
    {location.hostname==='127.0.0.1' && tracks.length>1 && <div className="library-run">
      <span>On this computer</span>
      <button className="neutral" onClick={()=>{
        const order=tracks.map(artistSong)
        player.open(order[0],order)
      }}><Play/>Play library</button>
    </div>}
    {tracks.map(track=><article key={track.id}>
      <div className="recording-row">
        <button className="recording" aria-expanded={selected===track.id} onClick={()=>select(selected===track.id?'':track.id)}>
          <img className="artwork" src={artwork(track)} alt="" loading="lazy"/>
          <span className="track-info"><strong>{track.title}</strong>
            <small className="desktop-meta">{track.versionName} · {track.format.toUpperCase()} · {displaySize(track.bytes)}</small>
            <span className="phone-meta"><span>{track.versionName}</span>·<span>{track.shared?'Shared':track.visibility==='public'?'Public':'Private'}</span></span>
          </span>
          <span className="track-length">{displayTime(track.seconds)}</span>
        </button>
        <StarButton item={track} kind="tracks" toggle={toggle}/>
        <span className="private-tag"><LockKeyhole/> {track.shared?'Shared':track.visibility==='public'?'Public':'Private'}</span>
        <PlaySong song={artistSong(track)} player={player}/>
      </div>
      {selected===track.id && <PrivateDetails player={player} track={track} updated={updated} hideFeedback={hideFeedback}/>}
    </article>)}
  </section>
}
