'use strict';
// Run from an ordinary clone. Never stage files automatically or force-push.
const {execFileSync}=require('node:child_process');
const fs=require('node:fs'),path=require('node:path');
const root=path.join(__dirname,'..');
const git=(...args)=>execFileSync('git',args,{cwd:root,encoding:'utf8'}).trimEnd();
const requireOk=(ok,msg)=>{if(!ok)throw Error(msg)};
const status=()=>git('status','--porcelain','--untracked-files=all');
const head=()=>git('rev-parse','HEAD');
const branch=()=>git('branch','--show-current');
const target=/^(?:https:\/\/github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)chenliuru\/CardLink-Web(?:\.git)?\/?$/i;
function remote(branchName){
 const ref='refs/heads/'+branchName;
 const [sha,name]=git('ls-remote','--exit-code','origin',ref).split(/\s+/);
 requireOk(name===ref&&sha===head(),'GitHub 分支与本地提交不一致，停止发布');
 return sha;
}
function checkOrigin(){
 for(const args of [[],['--push']]){
  const urls=git('remote','get-url',...args,'--all','origin').split('\n');
  requireOk(urls.length===1&&target.test(urls[0]),'请核对 origin，目标应为 chenliuru/CardLink-Web');
 }
}
function tests(){
 execFileSync(process.execPath,['--test',...fs.readdirSync(path.join(root,'tests')).filter(x=>x.endsWith('.test.cjs')).sort().map(x=>'tests/'+x)],{cwd:root,stdio:'inherit'});
 for(const file of ['d141-integration','d141-ui','d2-integration'])
  execFileSync(process.execPath,['tests/'+file+'.cjs'],{cwd:root,stdio:'inherit'});
}
function sync(message){
 checkOrigin();
 const b=branch();
 requireOk(b&&b!=='main','请从最新 main 创建开发分支');
 const start=head(), staged=git('write-tree');
 requireOk(!git('diff','--name-only')&&!git('ls-files','--others','--exclude-standard'),'尚有未暂存的文件，请逐项检查');
 const changed=git('diff','--cached','--name-only','--diff-filter=ACMRT','-z').split('\0').filter(Boolean);
 if(changed.length||git('diff','--cached','--name-only')){
  requireOk(message.trim(),'需要提交说明');
  git('diff','--cached','--check');
  for(const file of changed){
   requireOk(!/(^|\/)(\.env(?:\..*)?|node_modules|.*\.(?:log|out|dump|bak|zip|pem|key|p12|sqlite))($|\/)/i.test(file),'检测到非源码文件 '+file);
   const patch=git('diff','--cached','--no-color','--unified=0','--',file).split('\n').filter(line=>line.startsWith('+')&&!line.startsWith('+++')).join('\n');
   requireOk(!/(?:-----BEGIN [\w ]*PRIVATE KEY|github_pat_|gh[pousr]_[a-zA-Z0-9]{20,}|AKID\w{15,}|eyJ[\w-]{20,}\.eyJ|postgres(?:ql)?:\/\/[^\s/]+:[^\s/]+@)/i.test(patch),'请检查可能的凭据 '+file);
  }
  tests();
  requireOk(branch()===b&&head()===start&&git('write-tree')===staged&&!git('diff','--name-only'),'测试期间文件或分支变化');
  git('commit','-m',message);
 }else tests();
 requireOk(!status()&&branch()===b&&git('rev-parse','HEAD^{tree}')===staged,'工作区或提交异常，未推送');
 git('push','--set-upstream','origin','HEAD:refs/heads/'+b);
 console.log('GitHub 分支已核对',b,remote(b));
}
function pack(){
 checkOrigin();
 requireOk(!status(),'存在未提交文件，停止打包');
 const id=remote('main');
 tests();
 requireOk(!status()&&remote('main')===id,'测试期间版本发生变化');
 const files=git('ls-tree','--name-only',id+':frontend').split('\n');
 requireOk(files.includes('index.html')&&files.includes('cardlink.png')&&files.every(x=>x==='cardlink.png'||/^[\w.-]+\.(?:js|html|css)$/.test(x)),'请核对静态文件清单');
 const name='cardlink-'+id.slice(0,12)+'.zip';
 git('archive','--format=zip','--output='+name,id+':frontend');
 console.log('已按 GitHub main 打包',name,id);
}
try{
 const [action,...words]=process.argv.slice(2);
 if(action==='sync')sync(words.join(' '));
 else if(action==='pack')pack();
 else if(action==='test')tests();
 else throw Error('用法：test / sync / pack');
}catch(e){console.error(e.message);process.exitCode=1}
