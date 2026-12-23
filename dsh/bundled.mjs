import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { bin, executable } from './install.mjs';
import { dirname, resolve } from 'node:path';

// Electron can read files in app.asar. Only inspect the shipped packages and
// their declared skill assets. Never import contributed plug-in code.
export async function bundledSkills(patch = '') {
  const root = resolve(dirname(bin), '../..');
  const program = `
    const fs=require('node:fs'), p=require('node:path'), root=process.argv[1],rows=[];
    const disabled=[];
    const patch=fs.readFileSync(0,'utf8');
    if(patch){
      const rows=require(p.resolve(root,'../yaml')).parse(patch,{maxAliasCount:8})??[];
      if(!Array.isArray(rows))throw Error('profile');
      for(const entry of rows){
        if(!entry||typeof entry!=='object'||(entry.disabled!==undefined&&typeof entry.disabled!=='boolean'))throw Error('profile');
        if(entry.disabled)for(const field of ['name','id'])if(typeof entry[field]==='string')disabled.push(entry[field]);
      }
    }
    const walk=(dir,depth=0)=>{
      if(depth>3||!fs.existsSync(dir))return;
      for(const ent of fs.readdirSync(dir,{withFileTypes:true})){
        const file=p.join(dir,ent.name);
        if(ent.isDirectory()) walk(file,depth+1);
        else if(ent.isFile()&&ent.name==='SKILL.md' && fs.statSync(file).size<=98304){
          const pkg=p.relative(root,file).split(p.sep)[0],meta=JSON.parse(fs.readFileSync(p.join(root,pkg,'package.json'),'utf8'));
          rows.push({name:p.basename(dir),plugin:meta.name,version:meta.version,text:fs.readFileSync(file,'utf8')});
        }
      }
    };
    for(const entry of fs.readdirSync(root,{withFileTypes:true})){
      if(!entry.isDirectory()||!entry.name.startsWith('dsh-'))continue;
      walk(p.join(root,entry.name,'skills'));
      if(entry.name.startsWith('dsh-skill-'))walk(p.join(root,entry.name,'assets'));
    }
    process.stdout.write(JSON.stringify({rows,disabled}));
  `;
  const op = promisify(execFile)(executable, ['-e', program, root], {
    windowsHide: true,
    timeout: 12000,
    maxBuffer: 2 * 1024 * 1024,
    env: { SystemRoot: process.env.SystemRoot, PATH: process.env.PATH, ELECTRON_RUN_AS_NODE: '1' },
  });
  op.child.stdin.on('error', () => {});
  op.child.stdin.end(patch);
  const { stdout } = await op;
  return JSON.parse(stdout);
}
