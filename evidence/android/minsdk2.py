import urllib.request, zipfile, io, json, xml.etree.ElementTree as ET
ANDROID='{http://schemas.android.com/apk/res/android}'
HOSTS=['https://dl.google.com/dl/android/maven2','https://repo1.maven.org/maven2']
def fetch(g,a,v,ext):
    path=f"{g.replace('.','/')}/{a}/{v}/{a}-{v}.{ext}"
    for h in HOSTS:
        try:
            with urllib.request.urlopen(h+'/'+path, timeout=60) as r: return r.read()
        except Exception: pass
    return None
def manifest_min(blob):
    z=zipfile.ZipFile(io.BytesIO(blob))
    if 'AndroidManifest.xml' not in z.namelist(): return 'no-manifest'
    root=ET.fromstring(z.read('AndroidManifest.xml'))
    us=root.find('uses-sdk')
    if us is None: return 'absent'
    v=us.get(ANDROID+'minSdkVersion')
    return int(v) if v and v.isdigit() else (v or 'uses-sdk-no-minSdk')
if __name__=='__main__':
    import sys
    rows=[]
    for line in open('/tmp/aar_exact/list.txt'):
        g,a,v=line.strip().split('|')
        b=fetch(g,a,v,'aar')
        rows.append((g,a,v, manifest_min(b) if b else 'not-fetched'))
    json.dump(rows,open('/tmp/aar_exact/minsdk_rows.json','w'),indent=1)
    for r in rows: print('|'.join(map(str,r)))
