import { recount } from '../recount';

const repair = process.argv.includes('--repair');
const mismatches = await recount(repair);
console.log({ mismatches, repair });
if (mismatches && !repair) process.exitCode = 1;
