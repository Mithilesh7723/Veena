import React, {useEffect, useRef, useState} from 'react';
import {Camera, Trash2} from 'lucide-react';
import AvatarIcon, {AVATAR_PRESETS, getCustomAvatarImage, saveAvatar} from './ui/AvatarIcon';
import {registerBackHandler} from '@/services/backHandler';
import {hapticSelection} from '@/services/haptics';
import './popupGlass.css';
import './profileArt.css';

export default function AvatarPicker({current,name,close,commit}: {
  current:string; name:string; close:()=>void; commit:(id:string)=>void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const file = useRef<HTMLInputElement>(null);
  const [id, choose] = useState(current);
  const [photo, setPhoto] = useState(getCustomAvatarImage);
  const [error, warn] = useState('');
  const [busy, processing] = useState(false);
  useEffect(()=>{
    const node = dialog.current!;
    node.showModal();
    const off = registerBackHandler(()=>{close(); return true},150);
    return ()=>{off(); node.close()};
  },[close]);

  async function upload(source:File) {
    processing(true);
    warn('');
    try {
      const image = await createImageBitmap(source);
      const side = Math.min(image.width,image.height);
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = Math.min(640,side);
      canvas.getContext('2d')!.drawImage(image,(image.width-side)/2,(image.height-side)/2,side,side,0,0,canvas.width,canvas.height);
      image.close();
      setPhoto(canvas.toDataURL('image/webp',.92));
      choose('custom');
    } catch { warn('Couldn’t open that photo. Try another one.'); }
    finally {processing(false)}
  }
  function save() {
    try { saveAvatar(id,photo); }
    catch { warn('Couldn’t save. Check your free storage and try again.'); return; }
    commit(id);
  }
  return <dialog ref={dialog} className="veena-glass portrait-sheet" aria-label="Profile picture"
    onCancel={close} onClick={e=>{if(e.target===e.currentTarget) close()}}>
    <div className="flex flex-col max-h-[88dvh]">
      <header className="flex items-center justify-between px-3 pt-2 shrink-0">
        <button className="px-2 h-12 text-sm text-white/70" onClick={close}>Cancel</button>
        <h3 className="font-semibold text-sm">Profile picture</h3>
        <button className="px-3 h-12 text-sm font-semibold text-[#ffe1b9]" disabled={busy} onClick={save}>Save</button>
      </header>
      {error && <p role="alert" className="text-xs text-center text-rose-300">{error}</p>}
      <div className="overflow-y-auto overscroll-contain px-4 pb-5">
        <div className="portrait-rim mx-auto my-3 w-24 h-24" key={id}><AvatarIcon {...{id,name,photo}}/></div>
        <input hidden ref={file} type="file" accept="image/*" onChange={e=>{
          const item=e.target.files?.[0]; e.target.value=''; if(item) void upload(item);
        }}/>
        <div className="flex items-center justify-center gap-2 mb-4">
          <button disabled={busy} className="glass-control rounded-full px-5 h-12 flex gap-2 items-center text-xs" onClick={()=>file.current?.click()}>
            <Camera size={16}/>{busy?'Opening…':photo?'Change photo':'Choose photo'}
          </button>
          {photo && <button aria-label="Remove photo on save" className="glass-control rounded-full p-4" disabled={busy}
            onClick={()=>{setPhoto(null); if(id==='custom') choose('raag')}}><Trash2 size={16}/></button>}
        </div>
        <div className="grid grid-cols-3 gap-y-2">
          {[...AVATAR_PRESETS,{id:'custom',name:'My photo'}].map(p=>
            <button key={p.id} aria-pressed={id===p.id} disabled={busy} className="portrait-choice"
              onClick={()=>{hapticSelection(); if(p.id==='custom'&&!photo) file.current?.click(); else choose(p.id)}}>
              <span>{p.id==='custom'&&!photo?<Camera size={20}/>:<AvatarIcon id={p.id} name={name} photo={photo}/>}</span>
              {p.name}
            </button>)}
        </div>
      </div>
    </div>
  </dialog>
}
