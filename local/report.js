import {existsSync} from 'node:fs';
import {readSimulation,simulationFile} from './aggregate.js';
import {renderReport} from './report-view.js';

if(!existsSync(simulationFile)){
 console.error('Pornește mai întâi npm.cmd run preview:aggregate.');
 process.exitCode=1;
}else{
 // Render on demand only. No stale HTML artifact outliving the database.
 const now=Date.now();
 process.stdout.write(renderReport(readSimulation(simulationFile,now),new Date(now).toISOString()));

}
