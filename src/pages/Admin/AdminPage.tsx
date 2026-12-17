import { useEffect, useMemo, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { ArrowLeft, Film, Plus, Save, Trash2, Upload } from "lucide-react";
import type { Movie } from "../../types/movie";
import type { RecapCollection, RecapEpisode } from "../../types/recap";
type UploadRecord={id:string;filename:string;duration:number;size:number;format:string;url:string};
type Catalog={movies:Movie[];recaps:RecapCollection[];uploads:UploadRecord[]};
const blankMovie=():Movie=>({id:"",slug:"",title:"",synopsis:"",posterUrl:"",releaseYear:new Date().getFullYear(),genres:[],rating:0,status:"ongoing",featured:false,recapIds:[]});
const blankEpisode=(movieId=""):RecapEpisode=>({id:"",movieId,title:"",episodeNumber:1,duration:"",language:"မြန်မာ",videoUrl:"",publishedAt:new Date().toISOString().slice(0,10)});
export default function AdminPage(){
 const [key,setKey]=useState(()=>sessionStorage.getItem("cinema-vault-admin-key")||"");
 const [configured,setConfigured]=useState<boolean|null>(null);
 const [catalog,setCatalog]=useState<Catalog>({movies:[],recaps:[],uploads:[]});
 const [movie,setMovie]=useState<Movie>(blankMovie());
 const [episode,setEpisode]=useState<RecapEpisode>(blankEpisode());
 const [selectedMovieId,setSelectedMovieId]=useState("");
 const [message,setMessage]=useState(""); const [busy,setBusy]=useState(false); const [loaded,setLoaded]=useState(false);
 const selectedMovie=useMemo(()=>catalog.movies.find(x=>x.id===selectedMovieId),[catalog.movies,selectedMovieId]);
 const episodes=useMemo(()=>catalog.recaps.find(x=>x.movieId===selectedMovieId)?.episodes||[],[catalog.recaps,selectedMovieId]);
 async function request(path:string,init:RequestInit={}){const response=await fetch(path,{...init,headers:{"Content-Type":"application/json","x-admin-key":key,...(init.headers||{})}});const data=await response.json();if(!response.ok)throw new Error(data.error||"Admin request failed.");return data;}
 async function load(){setBusy(true);setMessage("");try{const data=await request("/api/admin/catalog");setCatalog(data);setSelectedMovieId(v=>v||data.movies[0]?.id||"");setLoaded(true);sessionStorage.setItem("cinema-vault-admin-key",key);}catch(e){setMessage(e instanceof Error?e.message:"Could not load catalog.");}finally{setBusy(false);}}
 useEffect(()=>{fetch("/api/admin/status").then(r=>r.json()).then(d=>setConfigured(Boolean(d.configured))).catch(()=>setConfigured(false));},[]);
 async function persist(next:Catalog){setBusy(true);setMessage("");try{await request("/api/admin/catalog",{method:"PUT",body:JSON.stringify({movies:next.movies,recaps:next.recaps})});setCatalog(c=>({...next,uploads:c.uploads}));setMessage("Saved. Movie and episode catalog updated.");}catch(e){setMessage(e instanceof Error?e.message:"Could not save catalog.");}finally{setBusy(false);}}
 function saveMovie(e:FormEvent){e.preventDefault();const id=movie.id.trim()||"movie-"+crypto.randomUUID();const slug=movie.slug.trim()||movie.title.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g,"-").replace(/^-|-$/g,"");const value={...movie,id,slug,releaseYear:Number(movie.releaseYear),rating:Number(movie.rating||0)};const exists=catalog.movies.some(x=>x.id===id);const next={...catalog,movies:exists?catalog.movies.map(x=>x.id===id?value:x):[...catalog.movies,value],recaps:exists?catalog.recaps:[...catalog.recaps,{movieId:id,episodes:[]}]};setMovie(value);setSelectedMovieId(id);void persist(next);}
 function removeMovie(id:string){if(!window.confirm("Delete this movie and all its episodes?"))return;const next={...catalog,movies:catalog.movies.filter(x=>x.id!==id),recaps:catalog.recaps.filter(x=>x.movieId!==id)};if(selectedMovieId===id){setSelectedMovieId("");setMovie(blankMovie());}void persist(next);}
 function saveEpisode(e:FormEvent){e.preventDefault();if(!selectedMovieId)return;const id=episode.id.trim()||"episode-"+crypto.randomUUID();const value={...episode,id,movieId:selectedMovieId,episodeNumber:Number(episode.episodeNumber)};const recaps=[...catalog.recaps];const i=recaps.findIndex(x=>x.movieId===selectedMovieId);if(i<0)recaps.push({movieId:selectedMovieId,episodes:[value]});else{const old=recaps[i];recaps[i]={...old,episodes:old.episodes.some(x=>x.id===id)?old.episodes.map(x=>x.id===id?value:x):[...old.episodes,value]};}const movies=catalog.movies.map(m=>m.id===selectedMovieId?{...m,recapIds:[...new Set([...(m.recapIds||[]),id])]}:m);void persist({...catalog,movies,recaps});setEpisode(value);}
 function removeEpisode(id:string){const movies=catalog.movies.map(m=>m.id===selectedMovieId?{...m,recapIds:(m.recapIds||[]).filter(x=>x!==id)}:m);void persist({...catalog,movies,recaps:catalog.recaps.map(x=>x.movieId===selectedMovieId?{...x,episodes:x.episodes.filter(ep=>ep.id!==id)}:x)});}
 return <div className="cv-page cv-studio cv-admin-page">
 <div className="cv-page-heading"><span className="cv-kicker"><Film size={14}/> CATALOG MANAGEMENT</span><h1>Admin Studio</h1><p className="cv-muted">Create and manage movies, recap episodes, and connect uploaded video files.</p><Link className="cv-back" to="/studio"><ArrowLeft size={14}/> Back to Recap Studio</Link></div>
 {configured===false&&<section className="cv-studio-panel"><h2>Admin access is not configured</h2><p className="cv-muted">Set ADMIN_API_KEY in the Render service environment before using catalog management. The admin key is not stored in movie data.</p></section>}
 {configured!==false&&<section className="cv-studio-panel"><div className="cv-studio-step"><span>01</span><div><h2>Admin authentication</h2><p>Enter the private key configured on the server</p></div></div><label className="cv-field-label" htmlFor="cv-admin-key">Admin API key</label><input id="cv-admin-key" className="cv-field" type="password" value={key} onChange={e=>setKey(e.target.value)} placeholder="ADMIN_API_KEY"/><button className="cv-button cv-button--primary" disabled={!key||busy} onClick={load}>{busy?"Loading...":"Unlock catalog"}</button></section>}
 {loaded&&<>
 <section className="cv-studio-panel"><div className="cv-studio-step"><span>02</span><div><h2>Movies</h2><p>{catalog.movies.length} movie records</p></div></div>
 <div className="cv-admin-movie-list">{catalog.movies.map(x=><div className="cv-admin-row" key={x.id}><button onClick={()=>{setMovie({...x,genres:[...x.genres],recapIds:[...x.recapIds]});setSelectedMovieId(x.id);}}><strong>{x.title}</strong><small>{x.releaseYear} · {x.status||"ongoing"}</small></button><button aria-label={"Delete "+x.title} onClick={()=>removeMovie(x.id)}><Trash2 size={15}/></button></div>)}</div>
 <form className="cv-admin-form" onSubmit={saveMovie}><h3>{catalog.movies.some(x=>x.id===movie.id)?"Edit movie":"Add movie"}</h3>
 <label>Movie title<input className="cv-field" required value={movie.title} onChange={e=>setMovie({...movie,title:e.target.value})}/></label>
 <label>Slug<input className="cv-field" value={movie.slug} onChange={e=>setMovie({...movie,slug:e.target.value})} placeholder="auto-generated-from-title"/></label>
 <label>Synopsis<textarea className="cv-field" rows={3} value={movie.synopsis} onChange={e=>setMovie({...movie,synopsis:e.target.value})}/></label>
 <label>Poster image URL<input className="cv-field" type="url" value={movie.posterUrl} onChange={e=>setMovie({...movie,posterUrl:e.target.value})}/></label>
 <div className="cv-admin-grid"><label>Release year<input className="cv-field" type="number" min="1888" max="2100" required value={movie.releaseYear} onChange={e=>setMovie({...movie,releaseYear:Number(e.target.value)})}/></label><label>Rating<input className="cv-field" type="number" min="0" max="10" step="0.1" value={movie.rating||0} onChange={e=>setMovie({...movie,rating:Number(e.target.value)})}/></label></div>
 <label>Genres (comma separated)<input className="cv-field" value={movie.genres.join(", ")} onChange={e=>setMovie({...movie,genres:e.target.value.split(",").map(v=>v.trim()).filter(Boolean)})}/></label>
 <label>Status<select className="cv-field" value={movie.status||"ongoing"} onChange={e=>setMovie({...movie,status:e.target.value as Movie["status"]})}><option value="ongoing">Ongoing</option><option value="completed">Completed</option></select></label>
 <label className="cv-admin-check"><input type="checkbox" checked={Boolean(movie.featured)} onChange={e=>setMovie({...movie,featured:e.target.checked})}/> Featured movie</label>
 <div className="cv-tool-actions"><button className="cv-button cv-button--primary" disabled={busy}><Save size={15}/> Save movie</button><button type="button" className="cv-button cv-button--secondary" onClick={()=>{setMovie(blankMovie());setSelectedMovieId("");}}><Plus size={15}/> New movie</button></div></form></section>
 {selectedMovie&&<section className="cv-studio-panel"><div className="cv-studio-step"><span>03</span><div><h2>Episodes · {selectedMovie.title}</h2><p>{episodes.length} recap episodes</p></div></div>
 {episodes.map(x=><div className="cv-admin-row" key={x.id}><button onClick={()=>setEpisode({...x})}><strong>{x.title}</strong><small>Episode {x.episodeNumber} · {x.videoUrl?"Video linked":"No video URL"}</small></button><button aria-label={"Delete "+x.title} onClick={()=>removeEpisode(x.id)}><Trash2 size={15}/></button></div>)}
 <form className="cv-admin-form" onSubmit={saveEpisode}><h3>{episodes.some(x=>x.id===episode.id)?"Edit episode":"Add episode"}</h3>
 <label>Episode title<input className="cv-field" required value={episode.title} onChange={e=>setEpisode({...episode,title:e.target.value})}/></label>
 <div className="cv-admin-grid"><label>Episode number<input className="cv-field" type="number" min="1" required value={episode.episodeNumber} onChange={e=>setEpisode({...episode,episodeNumber:Number(e.target.value)})}/></label><label>Duration<input className="cv-field" value={episode.duration||""} onChange={e=>setEpisode({...episode,duration:e.target.value})} placeholder="12 min"/></label></div>
 <label>Video URL<input className="cv-field" value={episode.videoUrl} onChange={e=>setEpisode({...episode,videoUrl:e.target.value})} placeholder="/source/filename.mp4 or /media/clip.mp4"/></label>
 <label>Published date<input className="cv-field" type="date" value={episode.publishedAt||""} onChange={e=>setEpisode({...episode,publishedAt:e.target.value})}/></label>
 <div className="cv-tool-actions"><button className="cv-button cv-button--primary" disabled={busy}><Save size={15}/> Save episode</button><button type="button" className="cv-button cv-button--secondary" onClick={()=>setEpisode(blankEpisode(selectedMovieId))}><Plus size={15}/> New episode</button></div></form></section>}
 <section className="cv-studio-panel"><div className="cv-studio-step"><span>04</span><div><h2>Uploaded videos</h2><p>Link a source video to the selected episode</p></div></div>{!catalog.uploads.length&&<p className="cv-muted">No uploads are available in this server session. Upload a video in Recap Studio, then unlock the catalog again.</p>}
 {catalog.uploads.map(x=><div className="cv-admin-row" key={x.id}><span><strong>{x.filename}</strong><small>{Math.round(x.duration)} sec · {(x.size/1048576).toFixed(1)} MB</small></span><button className="cv-admin-link" onClick={()=>{setEpisode(v=>({...v,videoUrl:x.url}));setMessage("Uploaded source video selected. Save the episode to link it.");}}><Upload size={14}/> Link video</button></div>)}</section>
 <p className="cv-tool-note">Storage note: catalog changes are saved under DATA_DIR. The current Render Free service has no persistent disk, so records and uploaded videos may reset after a restart or redeploy. Permanent storage requires a persistent database or disk.</p>
 </>}
 {message&&<p className="cv-import-message" role="status">{message}</p>}{busy&&<p className="cv-muted">Saving changes…</p>}
 </div>;
}
