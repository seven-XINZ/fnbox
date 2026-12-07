#!/usr/bin/env node
/* 管理功能读写验收：临时实例、临时授权目录，不碰真实数据。 */
import fs from 'node:fs';
import path from 'node:path';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tmp = fs.mkdtempSync('/tmp/fnbox-crud-');const dataDir=path.join(tmp,'var'),etcDir=path.join(tmp,'etc'),filesDir=path.join(tmp,'files');fs.mkdirSync(filesDir,{recursive:true});let port;
const free=()=>new Promise(r=>{const s=net.createServer();s.listen(0,'127.0.0.1',()=>{port=s.address().port;s.close(()=>r())})});
await free();let child=spawn(process.execPath,[path.join(ROOT,'server/index.js')],{env:{...process.env,SS_PORT:String(port),SS_HOST:'127.0.0.1',SS_BASE:'/app/fnbox',SS_DATA_DIR:dataDir,SS_ETC_DIR:etcDir,SS_AUTH_FILE:path.join(etcDir,'auth.env'),SS_PATHS_FILE:path.join(etcDir,'paths.env'),SS_ROOTS:filesDir,SS_SOCKETS:'',FNBOX_DOCKER_DAEMON_FILE:path.join(tmp,'docker/daemon.json')},stdio:'ignore'});
const B=`http://127.0.0.1:${port}/app/fnbox`;
for(let i=0;i<60;i++){try{if((await fetch(B+'/api/health')).ok)break}catch{}await new Promise(r=>setTimeout(r,150))}
let pass=0,fail=0;const ok=(n,d='')=>{pass++;console.log('✓',n,d)};const bad=(n,d='')=>{fail++;console.log('✗',n,d)};
async function call(method,p,body){const r=await fetch(B+p,{method,headers:body?{'content-type':'application/json'}:{},body:body?JSON.stringify(body):undefined});let j={};try{j=await r.json()}catch{};return{status:r.status,body:j,data:j.data??j}}
const eq=(n,a,b,d='')=>a===b?ok(n,d):bad(n,`${a} != ${b} ${d}`);
try{
 let s=await call('GET','/api/settings');const oldAccent=s.data.settings.accent;let w=await call('POST','/api/settings',{accent:'#22c55e'});eq('settings POST',w.status,200);let r=await call('GET','/api/settings');eq('settings 读回',r.data.settings.accent,'#22c55e');await call('POST','/api/settings',{accent:oldAccent});
 let a=await call('GET','/api/alerts');const oldCpu=a.data.rules.cpu;w=await call('POST','/api/alerts/rules',{cpu:91});eq('alerts rules POST',w.status,200);a=await call('GET','/api/alerts');eq('alerts 读回',a.data.rules.cpu,91);await call('POST','/api/alerts/rules',{cpu:oldCpu});
 let t=await call('POST','/api/tasks',{name:'mgmt-test',expr:'0 3 * * *',command:'true'});eq('tasks POST',t.status,200);const tid=t.data.task.id;let l=await call('GET','/api/tasks');eq('tasks 读回',l.data.tasks.some(x=>x.id===tid),true);await call('PATCH',`/api/tasks/${tid}`,{name:'mgmt-test-2',enabled:false});l=await call('GET','/api/tasks');eq('tasks PATCH',l.data.tasks.find(x=>x.id===tid)?.name,'mgmt-test-2');await call('DELETE',`/api/tasks/${tid}`);l=await call('GET','/api/tasks');eq('tasks DELETE',l.data.tasks.some(x=>x.id===tid),false);
 const src=path.join(filesDir,'src'),dst=path.join(filesDir,'dst');fs.mkdirSync(src,{recursive:true});fs.mkdirSync(dst,{recursive:true});
 let bk=await call('POST','/api/backups',{name:'mgmt-bk',source:src,dest:dst});eq('backups POST',bk.status,200);const bid=bk.data.job?.id;let bl=await call('GET','/api/backups');eq('backups 读回',bl.data.jobs.some(x=>x.id===bid),true);await call('DELETE',`/api/backups/${bid}`);bl=await call('GET','/api/backups');eq('backups DELETE',bl.data.jobs.some(x=>x.id===bid),false);
 let f=await call('POST','/api/files/mkdir',{path:path.join(filesDir,'mgmt')});eq('files mkdir',f.status,200);let fd=await call('PUT','/api/files/write?path='+encodeURIComponent(path.join(filesDir,'mgmt/a.txt')),{content:'hello-mgmt'});eq('files write',fd.status,200);let fr=await call('GET','/api/files/read?path='+encodeURIComponent(path.join(filesDir,'mgmt/a.txt')));eq('files 读回',fr.data.content,'hello-mgmt');let mv=await call('POST','/api/files/rename',{path:path.join(filesDir,'mgmt/a.txt'),name:'b.txt'});eq('files rename',mv.status,200);let del=await call('POST','/api/files/delete',{path:path.join(filesDir,'mgmt/b.txt')});eq('files delete',del.status,200);let tr=await call('GET','/api/files/trash');const trid=tr.data.items.find(x=>String(x.original).includes('mgmt/b.txt'))?.id;if(trid)await call('DELETE',`/api/files/trash/${trid}`);eq('files 回收站',!!trid,true);
 let m=await call('GET','/api/map/meta');const hub=m.data.hub;let mh=await call('POST','/api/map/hub',{name:'mgmt-hub',lat:30.1,lon:104.1});eq('map hub POST',mh.status,200);m=await call('GET','/api/map/meta');eq('map hub 读回',m.data.hub.name,'mgmt-hub');await call('POST','/api/map/hub',hub);
 let mr=await call('GET','/api/media/roots');const oldRoots=mr.data.roots;const nr=path.join(filesDir,'mediaroot');fs.mkdirSync(nr,{recursive:true});let mw=await call('POST','/api/media/roots',{roots:[nr]});eq('media roots POST',mw.status,200);mr=await call('GET','/api/media/roots');eq('media roots 读回',mr.data.roots.includes(nr),true);await call('POST','/api/media/roots',{roots:oldRoots});
 let dc=await call('GET','/api/docker/config');eq('docker config 初次读取',dc.status,200);
 const badDc=await call('POST','/api/docker/config',{data:{},confirm:'WRONG'});eq('docker config 缺确认拒绝',badDc.status,400);
 const badDc2=await call('POST','/api/docker/config',{data:{'registry-mirrors':['not-a-url']},confirm:'DOCKER_DAEMON'});eq('docker config 非法镜像地址拒绝',badDc2.status,400);
 const badDc3=await call('POST','/api/docker/config',{data:{hosts:['tcp://0.0.0.0:2375']},confirm:'DOCKER_DAEMON'});eq('docker config 拒绝暴露 TCP API',badDc3.status,400);
 const cfg1={'registry-mirrors':['https://docker.1ms.run'],'log-driver':'json-file','log-opts':{'max-size':'100m','max-file':'5'},'live-restore':true};
 let dw=await call('POST','/api/docker/config',{data:cfg1,confirm:'DOCKER_DAEMON'});eq('docker config 写入',dw.status,200);dc=await call('GET','/api/docker/config');eq('docker config 读回',JSON.stringify(dc.body.data),JSON.stringify(cfg1));
 const cfg2={...cfg1,'registry-mirrors':['https://docker.fnnas.com']};
 const badRestart=await call('POST','/api/docker/config',{data:cfg2,confirm:'DOCKER_DAEMON',restart:true});eq('docker config 重启缺确认拒绝且不写盘',badRestart.status,400);dc=await call('GET','/api/docker/config');eq('docker config 拒绝后未变',JSON.stringify(dc.body.data),JSON.stringify(cfg1));
 const badRollback=await call('POST','/api/docker/config/rollback',{});eq('docker config 回滚缺确认拒绝',badRollback.status,400);
 dw=await call('POST','/api/docker/config',{data:cfg2,confirm:'DOCKER_DAEMON'});eq('docker config 二次写入',dw.status,200);eq('docker config 生成备份',!!dw.data.backup,true);
 let rb=await call('POST','/api/docker/config/rollback',{confirm:'DOCKER_ROLLBACK'});eq('docker config 回滚',rb.status,200);dc=await call('GET','/api/docker/config');eq('docker config 回滚读回',JSON.stringify(dc.body.data),JSON.stringify(cfg1));
 let j=await call('POST','/api/jobs',{type:'demo',title:'mgmt-job',durationMs:200});eq('jobs POST',j.status,200);const jid=j.data.job?.id;let jl=await call('GET','/api/jobs');eq('jobs 读回',jl.data.jobs?.some(x=>x.id===jid)||jl.data.list?.some(x=>x.id===jid),true);
 console.log(`\n管理功能读写结果：${pass} 通过，${fail} 失败`);
}catch(e){console.error(e);fail++}
child.kill('SIGTERM');
setTimeout(() => { fs.rmSync(tmp, { recursive: true, force: true }); process.exit(fail ? 1 : 0); }, 500);
