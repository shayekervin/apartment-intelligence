import {collect} from "./live-collector.mjs";
if(process.argv[2]!=="--confirmed-permission")throw Error("Explicit operator permission required");
const result=await collect(process.argv.slice(3));
process.stdout.write(JSON.stringify(result,null,2)+"\n");
