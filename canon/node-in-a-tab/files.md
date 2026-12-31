# Files

One tree of folders and files in memory that all programs share.

- It lies in one `SharedArrayBuffer` that can grow to 2 GB. Every program reads and writes it by itself, without asking anybody. Whoever reads or changes something holds a lock for that moment, so nobody sees half a change. If the owner of the lock has ended, the next one takes it, and finds the tree whole: a change counts only from its last step on.
- So once a program is warm, reading a small file takes less than 0.05 ms, `stat` less than 0.01, and creating a file less than 0.1. That is measured in every build, because everything that npm does is thousands of small files.
- What programs notice is as on Linux: links, hard links, the marks for reading, writing and running, times to the millisecond, `rename` over something that exists, a file that is deleted while somebody still has it open, `O_APPEND` with several writers, and the error codes, such as `ENOENT` and `ENOTEMPTY`. Every program is the user with the number 1000, everything belongs to it, and what the marks don't allow it fails with `EACCES`.
- `fs.watch` tells every program what has changed in a folder, also below it if asked.
- `/tmp`, `/dev/null`, `/dev/stdin`, `/dev/stdout`, `/dev/stderr` and `/dev/tty` are there. `/proc` isn't, except `/proc/self/fd`.
- The page can read, write, list and watch the same files through the [calls](calls.md). It isn't allowed to sleep, so the kernel does it for it.
- When memory is used up, writing fails with `ENOSPC`, and everything goes on.

## Keeping them

Nothing is kept by itself when the tab closes. `save` gives the home folder in pieces to whoever uses this, and `restore` brings it back.

- `save({ apart, without })` gives `{ pieces, apart }`. `pieces` is a list of `Blob`s with the home folder in them. A piece in which nothing changed is the very same object as last time, and only the others are made anew.
- **`apart`** names folders that get pieces of their own, such as packages that can be fetched again. In the answer it is a list of `{ folder, pieces }`, one for each that is there, in the order in which they were named. `pieces` has nothing of them, not even their names.
- **`without`** names folders and files that are in neither.
- Both are lists of paths below the home folder, at any depth, such as `project/node_modules`. One that isn't there counts as not named. **One that lies inside another one that was named gets pieces of its own as well,** and the outer one has nothing of it, so that either can come back without the other. What lies inside one that `without` names is in neither. A full path, and one that leads out of the home folder, fails with `EINVAL`, so that nobody believes that something was left out.
- `restore({ pieces, apart, without })` takes what `save` gave. Any of `apart` can be missing, and then that folder isn't there and all the rest is. What `without` names is left alone if it is there already.
- What was saved before there was `apart` comes back as well, as `{ pieces }`.
- A change in a folder that is kept apart makes no piece of `pieces` anew, and the other way round. When a folder is named that wasn't named before, or no longer is, only what has to move is made anew, and a file of more than 1 MB outside of that folder never is.
- A file with one name in such a folder and another one outside is kept in both places, and comes back as two files.
- Programs go on while a save is made. So what `save` gives is the home folder with the names that it had at one moment, and can always be brought back. A file that a program is writing into right then can have a part of its new contents, as after a power cut, and the next `save` has all of it.
- With 200 MB of packages kept apart, a save after a change to one small file takes no longer than in an empty home folder.
