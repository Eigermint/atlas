const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const {spawn,execFileSync} = require('node:child_process');
const {once} = require('node:events');
const {setTimeout: delay} = require('node:timers/promises');
const root = path.resolve(__dirname,'..');
const binary = path.resolve(process.env.ATLAS_RELAY_BINARY || path.join(root,'../bin/atlas-sync'));

async function services(temp) {
  const socket=http.createServer();
  socket.listen(0,'127.0.0.1');await once(socket,'listening');
  const address='127.0.0.1:'+socket.address().port;
  await new Promise(resolve=>socket.close(resolve));
  const service=path.join(temp,'server');
  await fs.mkdir(service,{mode:0o700});
  const env={...process.env,ATLAS_LISTEN:address,ATLAS_PUBLIC_URL:'http://'+address,ATLAS_DATA_DIR:service};
  let relay,stopped;
  async function stop(){
    if(!relay)return;
    relay.kill('SIGTERM');await stopped;relay=null;
  }
  async function start(){
    relay=spawn(binary,['serve'],{env,stdio:['ignore','ignore','inherit']});
    stopped=once(relay,'exit');
    const deadline=Date.now()+10000;
    while(relay.exitCode===null&&Date.now()<deadline){
      try{if((await fetch(env.ATLAS_PUBLIC_URL+'/health')).ok)return;}
      catch(error){if(relay.exitCode!==null)throw error;}
      await delay(50);
    }
    throw Error('Служба обмена не запустилась');
  }
  const pair=()=>execFileSync(binary,['pair'],{env,encoding:'utf8'}).trim();
  return {start,stop,pair};
}
async function client(dir) {
  const web=path.join(dir,'web'),state=path.join(dir,'state');
  await fs.mkdir(web,{recursive:true});
  for(const name of ['index.html','examples','ui','library.html','library.css','library.js','workspace','catalog.py','bridge.py']){
    await fs.cp(path.join(root,name),path.join(web,name),{recursive:true});
  }
  const host=spawn(process.env.ATLAS_PYTHON||'python3',['-B',path.join(root,'macOS/host.py'),'--root',web,'--state',state,'--port','0'],
    {stdio:['pipe','pipe','inherit'],env:{...process.env,ATLAS_RELAY_BINARY:binary,ATLAS_STATE_DIR:state,ATLAS_TESTING:'1'}});
  const stopped=once(host,'exit');
  const [line]=await Promise.race([once(host.stdout,'data'),stopped.then(()=>{throw Error('Служба приложения не запустилась');})]);
  const origin=line.toString().trim();
  async function api(route,body){
    const res=await fetch(origin+'/api/'+route,{method:body?'POST':'GET',headers:{'X-Atlas-Client':'1','Content-Type':'application/json'},body:body&&JSON.stringify(body)});
    const result=await res.json();
    assert.ok(res.ok,result.error);return result;
  }
  return {origin,api,team:(action,args)=>api('team',{action,...args}),stop:async()=>{host.stdin.end();await stopped;}};
}

// These workflows begin after first run. setup.cjs and lesson.cjs start with a clean profile.
async function configuredLibrary(origin){
  const response=await fetch(origin+'/api/intro',{method:'POST',
    headers:{'X-Atlas-Client':'1','Content-Type':'application/json'},
    body:JSON.stringify({rev:0,value:{version:1,done:true}})});
  assert.equal(response.status,200);
}
module.exports={client,services,configuredLibrary};
