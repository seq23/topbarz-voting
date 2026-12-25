# Proof only (never merged): hold apt's front-end lock the way a left-behind root apt-get does.
# apt locks with fcntl record locks, so this is the same lock apt-get itself tries to take.
import fcntl
import os
import sys
import time

lock = open("/var/lib/dpkg/lock-frontend", "w")
fcntl.lockf(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
with open("/tmp/lock-held", "w") as marker:
    marker.write(str(os.getpid()))
time.sleep(int(sys.argv[1]))
