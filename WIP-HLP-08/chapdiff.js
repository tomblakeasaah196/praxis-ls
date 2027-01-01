// code each chapter covers that changed since the pause began
const src=require("/home/user/praxis-ls/scripts/guide/sources"); const fs=require("fs"),path=require("path");
const {parseChapter}=require("/home/user/praxis-ls/packages/shared/guide/parse"); const {execFileSync}=require("child_process");
process.chdir("/home/user/praxis-ls");
const ch=execFileSync("git",["diff","--name-only","408d9eeb5e","HEAD"],{encoding:"utf8"}).split("\n").filter(f=>f&&!/\.(test|spec)\./.test(f));
const out={};
for(const f of fs.readdirSync(src.MANUAL_DIR).filter(f=>/^[a-z0-9-]+\.md$/.test(f)&&f!=="README.md")){
 const slug=f.slice(0,-3); const {chapter}=parseChapter(fs.readFileSync(path.join(src.MANUAL_DIR,f),"utf8"),{slug});
 const cov=src.chapterSources(chapter); const u=(x,ps)=>ps.some(p=>x===p||x.startsWith(p.replace(/\/+$/,"")+"/"));
 out[slug]=ch.filter(x=>u(x,cov));
 const last=execFileSync("git",["log","-1","--format=%cd","--date=short","--",`doc/manual/${f}`],{encoding:"utf8"}).trim();
 const words=fs.readFileSync(path.join(src.MANUAL_DIR,f),"utf8").split(/\s+/).length;
 console.log(slug.padEnd(26),String(out[slug].length).padStart(4),"files changed;",words,"words; last text change",last,"; sections",chapter.sections.map(s=>s.screen).filter(Boolean).length);
}
fs.writeFileSync(process.argv[2]+"/chapdiff.json",JSON.stringify(out,null,1));
