# WASI has no folder that a program is in: it begins in /. python3.js says where it was started, and that is taken over here
import os, sys
os.environ.pop('PYTHONHOME', None)
try: os.chdir(os.environ.get('PWD', '/'))
except OSError: pass
script = os.environ.pop('PYTHON_SCRIPT', None)
if script and getattr(sys, 'argv', None): sys.argv[0] = script
del script
