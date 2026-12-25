import { app } from 'electron';

app.setPath('appData', process.argv[2]);
app.commandLine.appendSwitch('mute-audio');
await import('../../desktop/main.js');
