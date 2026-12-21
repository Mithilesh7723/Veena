"""One-time setup on a trusted, connected Android device after launching Veena."""
import base64
import hashlib
import json
from pathlib import Path
import subprocess
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import padding, rsa

folder = '/sdcard/Android/data/com.veena.music/files/'
public = subprocess.check_output(['adb','exec-out','cat',folder+'flare-public.der'])
fingerprint = base64.b64encode(hashlib.sha256(public).digest())
pid = subprocess.check_output(['adb','shell','pidof','-s','com.veena.music']).decode().strip()
log = subprocess.check_output(['adb','logcat','-d','--pid='+pid,'-s','VeenaFlare:I'])
if b'Public fingerprint '+fingerprint not in log:
    raise SystemExit('Unable to verify device. Relaunch Veena first.')
if b'Credentials installed' in log:
    raise SystemExit('Already configured.')
key = serialization.load_der_public_key(public)
if not isinstance(key,rsa.RSAPublicKey) or key.key_size != 2048:
    raise SystemExit('Invalid device key')
envelope = {}
for provider in ('gemini','elevenlabs','sarvam'):
    raw = (Path.home()/'.config/veena'/(provider+'.key')).read_bytes().strip()
    encrypted = key.encrypt(raw,padding.OAEP(padding.MGF1(hashes.SHA1()),hashes.SHA256(),None))
    envelope[provider] = base64.b64encode(encrypted).decode()
subprocess.run(['adb','shell','-T',f'cd {folder} && cat > flare-install.tmp && mv flare-install.tmp flare-install.json'],
               input=json.dumps(envelope).encode(),check=True)
print('Encrypted setup transferred. Use Ask Veena to finish.')
