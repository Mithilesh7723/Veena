"""Build a verified, Netlify manifest and download redirects from the production APK."""
import argparse, getpass, hashlib, json, os, re, shutil, subprocess, tempfile, time
import urllib.request, urllib.error
from pathlib import Path

SIGNER = '1b99c223b383a46144886bd2d45302f3e7227b31d185c9864b48ddcb6071babe'

def version(value):
    if not re.fullmatch(r'(?:0|[1-9]\d*)(?:\.(?:0|[1-9]\d*)){2}', value):
        raise ValueError('Expected a stable major.minor.patch version')
    return tuple(map(int, value.split('.')))

def digest(path):
    with path.open('rb') as f:
        return hashlib.file_digest(f,'sha256').hexdigest()

def verify_signer(report):
    # Build Tools 36 prints "Signer #1", 37 prints "V3.0 Signer:".
    digests = [line.split('certificate SHA-256 digest:', 1)[1].strip().lower()
               for line in report.splitlines() if 'certificate SHA-256 digest:' in line]
    if digests != [SIGNER]:
        raise ValueError('Wrong or ambiguous production signer')

def prepare(folder, tag):
    if not tag.startswith('v'):
        raise ValueError('Expected a v-prefixed tag')
    name = tag[1:]
    version(name)
    apk = folder / f'Veena-{tag}-release.apk'
    checksum = apk.with_suffix('.apk.sha256')
    sha = digest(apk)
    if checksum.read_text().split() != [sha,apk.name]:
        raise ValueError('Checksum or filename mismatch')
    cert = subprocess.check_output(['apksigner','verify','--print-certs',apk], text=True)
    verify_signer(cert)
    info = subprocess.check_output(['aapt','dump','badging',apk],text=True).splitlines()[0]
    match = re.match(r"package: name='com\.veena\.music' versionCode='(\d+)' versionName='([^']+)'",info)
    if not match or match[2] != name:
        raise ValueError('APK package or version does not match release')
    data = dict(version=name,versionCode=int(match[1]),sha256=sha,size=apk.stat().st_size)
    # Publish only explicitly public text, never private repo links or generated changelogs.
    notes = folder/'public-notes.txt'
    if notes.exists():
        data['notes'] = notes.read_text(encoding='utf-8')[:4000]
    return data,[apk,checksum]


ROOT = Path(__file__).resolve().parents[2]
SITE = '047fcd03-e9cb-43ec-bd91-26b7f0c51811'
API = 'https://api.netlify.com/api/v1'

def build_site(source, target, data):
    # Serve the exact original media under content-addressed paths. Old links
    # remain usable, and only changed assets need a fresh download.
    paths = {}
    for asset in sorted((source/'assets').iterdir()):
        if not asset.is_file():
            continue
        url = f'static/{digest(asset)[:16]}/{asset.name}'
        (target/url).parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(asset, target/url)
        paths['assets/'+asset.name] = url

    css = (source/'site.css').read_text()
    js = (source/'site.js').read_text()
    for name in ('index.html','privacy.html'):
        html = (source/name).read_text()
        html = html.replace('<link rel="stylesheet" href="site.css">', f'<style>{css}</style>')
        html = html.replace('<script src="site.js"></script>', f'<script>{js}</script>')
        label = f"v{data['version']} · Android 6.0+ · {data['size']/1e6:.1f} MB"
        html = html.replace('<div id="version">Android 6.0+ · Signed APK</div>',
                            f'<div id="version" data-release="{data["version"]}">{label}</div>')
        for original, url in paths.items():
            html = html.replace(original, url)
        (target/name).write_text(html)
    (target/'_headers').write_text("""/*
  X-Content-Type-Options: nosniff
  Referrer-Policy: strict-origin-when-cross-origin
  Access-Control-Allow-Origin: *
/static/*
  Cache-Control: public, max-age=31536000, immutable
/api/version
  Cache-Control: no-store
/version.json
  Cache-Control: no-store
""")

def package(folder, tag, target):
    data, _ = prepare(folder,tag)
    target.mkdir(parents=True,exist_ok=False)
    build_site(ROOT/'landing', target, data)
    write_routes(target, data, [])
    return data

def write_routes(target, data, previous):
    # Keep old prompts pinned to their original bytes, including both bridge APKs.
    versions = sorted(set(['1.2.3', '1.2.4', data['version'], *previous]), key=version)
    data['downloads'] = versions
    base = 'https://github.com/Mithilesh7723/Veena-Releases/releases/download'
    routes = ['/api/version /version.json 200']
    for file in sorted((target/'static').glob('*/*')):
        routes.append(f'/assets/{file.name} /{file.relative_to(target).as_posix()} 302')
    for number in versions:
        file = f'Veena-v{number}-release.apk'
        url = f'{base}/v{number}/{file}'
        if number == data['version']:
            routes.extend([f'/download/checksum {url}.sha256 302', f'/download {url} 302'])
        for suffix in ('', '.sha256'):
            routes.append(f'/downloads/{file}{suffix} {url}{suffix} 302')
    (target/'_redirects').write_text('\n'.join(routes)+'\n')
    (target/'version.json').write_text(json.dumps(data))

def check_upgrade(old,new):
    if version(new['version']) == version(old['version']):
        if any(new[k]!=old[k] for k in ('sha256','versionCode','size')):
            raise ValueError('Reused release version with different APK')
    elif version(new['version']) < version(old['version']) or new['versionCode'] <= old['versionCode']:
        raise ValueError('Refusing rollback or non-increasing versionCode')

def request(url,body=None,headers=None,method=None):
    req=urllib.request.Request(url,body,headers or {},method=method)
    with urllib.request.urlopen(req,timeout=240) as res:
        return res.read()

def deploy(path,data,production,token):
    def api(route,body=None,method=None):
        binary=isinstance(body,bytes)
        headers={'Authorization':'Bearer '+token,'Content-Type':'application/octet-stream' if binary else 'application/json'}
        payload=body if binary or body is None else json.dumps(body).encode()
        return json.loads(request(API+route,payload,headers,method) or '{}')
    site=api('/sites/'+SITE)
    if site['name']!='veena-horizonflare':
        raise ValueError('Unexpected Netlify project')
    previous=site.get('published_deploy')
    if previous:
        base=previous['deploy_ssl_url']
        old=json.loads(request(base+'/api/version'))
        check_upgrade(old,data)
        write_routes(path, data, [old['version'], *old.get('downloads', [])])
    files={}
    for file in path.rglob('*'):
        if file.is_file():
            files['/'+file.relative_to(path).as_posix()]=hashlib.sha1(file.read_bytes(),usedforsecurity=False).hexdigest()
    # Explicit draft is the default. Only the gated release workflow requests production.
    job=api('/sites/'+SITE+'/deploys',{'draft':not production,'files':files,'title':'Veena v'+data['version']})
    route='/deploys/'+job['id']
    print('Deployment',job['id'],flush=True)
    for sha in job.get('required',[]):
        key=next(k for k,v in files.items() if v==sha)
        for attempt in range(3):
            try:
                api(route+'/files'+key,(path/key[1:]).read_bytes(),'PUT')
                break
            except urllib.error.HTTPError as error:
                if error.code not in (408,429,500,502,503,504) or attempt==2:
                    raise
            except (TimeoutError,urllib.error.URLError,ConnectionError):
                if attempt==2:
                    raise
            time.sleep(3*(attempt+1))
    for _ in range(100):
        result=api(route)
        if result['state']=='ready':
            url=result['deploy_ssl_url']
            print('Ready:',url)
            if json.loads(request(url+'/api/version'))!=data:
                raise ValueError('Deployed version mismatch')
            if not production and (api('/sites/'+SITE).get('published_deploy') or {}).get('id')==job['id']:
                raise RuntimeError('Unexpected production change')
            return
        if result['state']=='error':
            raise RuntimeError(result.get('error_message','Deployment failed'))
        time.sleep(2)
    raise TimeoutError('Check deployment status in Netlify')

if __name__=='__main__':
    parser=argparse.ArgumentParser()
    parser.add_argument('tag')
    parser.add_argument('folder',type=Path)
    mode=parser.add_mutually_exclusive_group(required=True)
    mode.add_argument('--output',type=Path)
    mode.add_argument('--draft',action='store_true')
    mode.add_argument('--production',action='store_true')
    args=parser.parse_args()
    if args.output:
        print(package(args.folder,args.tag,args.output))
    else:
        token=os.environ.get('NETLIFY_AUTH_TOKEN') or getpass.getpass('Netlify token: ')
        with tempfile.TemporaryDirectory() as tmp:
            path=Path(tmp)/'site'
            data=package(args.folder,args.tag,path)
            deploy(path,data,args.production,token)
