# Files

One tree of folders and files in memory that all programs share.

- It lies in one `SharedArrayBuffer` that can grow to 2 GB. Every program reads and writes it by itself, without asking anybody. Whoever reads or changes something holds a lock for that moment, so nobody sees half a change. If the owner of the lock has ended, the next one takes it, and finds the tree whole: a change counts only from its last step on.
- So once a program is warm, reading a small file takes less than 0.05 ms, `stat` less than 0.01, and creating a file less than 0.1. That is measured in every build, because everything that npm does is thousands of small files.
- What programs notice is as on Linux: links, hard links, the marks for reading, writing and running, times to the millisecond, `rename` over something that exists, a file that is deleted while somebody still has it open, `O_APPEND` with several writers, and the error codes, such as `ENOENT` and `ENOTEMPTY`. Every program is the user with the number 1000, everything belongs to it, and what the marks don't allow it fails with `EACCES`.
- `fs.watch` tells every program what has changed in a folder, also below it if asked.
- `/tmp`, `/dev/null`, `/dev/stdin`, `/dev/stdout`, `/dev/stderr` and `/dev/tty` are there. `/proc` isn't, except `/proc/self/fd`.
- The page can read, write, list and watch the same files through the [calls](calls.md). It isn't allowed to sleep, so the kernel does it for it.
- When memory is used up, writing fails with `ENOSPC`, and everything goes on.
- Nothing is kept by itself when the tab closes. `save` and `restore` give the files in pieces to whoever uses this. Only the pieces that changed are made anew. Programs go on while that is done. So what `save` gives is the home folder with the names that it had at one moment, and can always be brought back. A file that a program is writing into right then can have a part of its new contents, as after a power cut, and the next `save` has all of it.
