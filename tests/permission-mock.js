// Route fixtures represent a reconciled store with a valid matching grant.
// permission.test.js exercises denial, state changes and concurrent consumption.
export function permissionMock([op,key]){
 if(op==='EVAL'&&key.includes('masscall-permit'))return 1;
 if(op==='SET'&&key.startsWith('permission:v2:'))return 'OK';
}
