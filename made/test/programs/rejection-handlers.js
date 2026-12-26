process.on('unhandledRejection',(e,p)=>{console.log('handler',e.message);process.nextTick(()=>console.log('tick after'))});process.on('rejectionHandled',()=>console.log('late'));
const p=Promise.reject(new Error('one'));setTimeout(()=>p.catch(()=>console.log('caught late')),5);const q=Promise.reject(new Error('two'));process.nextTick(()=>q.catch(()=>console.log('caught in time')));
