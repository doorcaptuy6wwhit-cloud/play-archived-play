#!/usr/bin/env node

const fs = require('fs');
const path = require('path');
const os = require('os');
const readline = require('readline');
const { spawn, execSync } = require('child_process');

const DATA_DIR = path.join(os.homedir(), '.play-archived');
const DB_FILE = path.join(DATA_DIR, 'procesos.json');

if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
if (!fs.existsSync(DB_FILE)) fs.writeFileSync(DB_FILE, JSON.stringify([], null, 2));

const leerDB = () => JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
const guardarDB = (data) => fs.writeFileSync(DB_FILE, JSON.stringify(data, null, 2));

const args = process.argv.slice(2);

// Verificar si el proceso sigue vivo
function estaVivo(pid) {
  if (!pid) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return false;
  }
}

// Obtener memoria RAM de los procesos en Windows (en MB)
function obtenerMemoriaMap() {
  const memMap = {};
  try {
    const out = execSync('tasklist /FO CSV /NH', { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    out.split('\n').forEach(line => {
      const cols = line.split('","');
      if (cols.length >= 5) {
        const pid = parseInt(cols[1].replace(/"/g, ''), 10);
        const memRaw = cols[4].replace(/[^0-9]/g, '');
        if (!isNaN(pid) && memRaw) {
          memMap[pid] = (parseInt(memRaw, 10) / 1024).toFixed(1) + ' MB';
        }
      }
    });
  } catch (e) {}
  return memMap;
}

// Actualizar estados (online / stopped)
function actualizarEstados() {
  const lista = leerDB();
  let cambios = false;
  for (let p of lista) {
    if (p.estado === 'online' && !estaVivo(p.pid)) {
      p.estado = 'stopped';
      cambios = true;
    }
  }
  if (cambios) guardarDB(lista);
  return lista;
}

// Iniciar un proceso en segundo plano
function arrancarProceso(rutaCarpeta, nombreArchivo, alias, silencioso = false) {
  const rutaCompleta = path.join(rutaCarpeta, nombreArchivo);
  const logFile = path.join(DATA_DIR, `${alias}.log`);
  const out = fs.openSync(logFile, 'a');
  const err = fs.openSync(logFile, 'a');

  const ext = path.extname(nombreArchivo).toLowerCase();
  let cmd = 'node';
  let cmdArgs = [rutaCompleta];

  if (ext === '.py') {
    cmd = 'python';
  } else if (ext === '.bat' || ext === '.cmd') {
    cmd = 'cmd.exe';
    cmdArgs = ['/c', rutaCompleta];
  }

  try {
    const child = spawn(cmd, cmdArgs, {
      cwd: rutaCarpeta,
      detached: true,
      stdio: ['ignore', out, err],
      windowsHide: true
    });

    child.unref();

    setTimeout(() => {
      const vivo = estaVivo(child.pid);
      const estadoInicial = vivo ? 'online' : 'stopped';

      let lista = leerDB().filter(item => item.nombre !== alias);
      lista.push({
        nombre: alias,
        ruta: rutaCarpeta,
        archivo: nombreArchivo,
        pid: child.pid,
        estado: estadoInicial,
        logFile: logFile,
        inicio: new Date().toLocaleString()
      });
      guardarDB(lista);

      if (!silencioso) {
        console.clear();
        console.log('┌──────────────────────────────────────────────────┐');
        console.log(`│ Proceso : ${alias.padEnd(39)}│`);
        console.log(`│ Archivo : ${nombreArchivo.padEnd(39)}│`);
        console.log(`│ PID     : ${String(child.pid).padEnd(39)}│`);
        if (estadoInicial === 'online') {
          console.log('│ Estado  : \x1b[32mONLINE\x1b[0m                                 │');
        } else {
          console.log('│ Estado  : \x1b[31mSTOPPED (Error al iniciar)\x1b[0m             │');
        }
        console.log('└──────────────────────────────────────────────────┘');
        console.log('\nUsá "play archived monit" para abrir el panel de control.');
        process.exit(0);
      }
    }, 1000);

  } catch (error) {
    if (!silencioso) {
      console.log('\x1b[31mEstado: STOPPED - Error crítico:\x1b[0m', error.message);
    }
  }
}

// ==========================================
// COMANDO INTERNO: play archived boot (Al prender Windows)
// ==========================================
if (args[0] === 'archived' && args[1] === 'boot') {
  const lista = leerDB();
  if (lista.length === 0) process.exit(0);
  lista.forEach(p => {
    if (!estaVivo(p.pid) && fs.existsSync(path.join(p.ruta, p.archivo))) {
      arrancarProceso(p.ruta, p.archivo, p.nombre, true);
    }
  });
  setTimeout(() => process.exit(0), 2500);
  return;
}

// ==========================================
// COMANDO: play archived windosw start / windows start
// ==========================================
if (
  args[0] === 'archived' &&
  (args[1] === 'windosw' || args[1] === 'windows') &&
  (args[2] === 'start' || args[2] === 'stop')
) {
  const startupDir = path.join(
    process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'),
    'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup'
  );
  const vbsPath = path.join(startupDir, 'play-archived-autostart.vbs');

  if (args[2] === 'start') {
    const nodeExe = process.execPath;
    const scriptPath = __filename;
    const vbsContent = `Set WshShell = CreateObject("WScript.Shell")\nWshShell.Run """${nodeExe}"" ""${scriptPath}"" archived boot", 0, False\n`;

    try {
      fs.writeFileSync(vbsPath, vbsContent, 'utf8');
      console.log('\x1b[32m[OK] Auto-inicio de Windows ACTIVADO.\x1b[0m');
      console.log('Cada vez que prendas la PC, tus servidores van a arrancar solos en segundo plano.');
      console.log(`Archivo de arranque creado en: ${vbsPath}`);
    } catch (err) {
      console.log('\x1b[31m[ERROR] No se pudo configurar el inicio automático:\x1b[0m', err.message);
    }
  } else {
    if (fs.existsSync(vbsPath)) {
      fs.unlinkSync(vbsPath);
      console.log('\x1b[33m[OK] Auto-inicio de Windows DESACTIVADO.\x1b[0m');
    } else {
      console.log('El auto-inicio no estaba activado.');
    }
  }
  process.exit(0);
}

// ==========================================
// COMANDO: play archived monit (Diseño PM2 Monit)
// ==========================================
if (args[0] === 'archived' && args[1] === 'monit') {
  let seleccionado = 0;
  let modoComando = false;
  let textoComando = '';
  let mensajeEstado = 'Listo';

  readline.emitKeypressEvents(process.stdin);
  if (process.stdin.isTTY) process.stdin.setRawMode(true);

  const limpiarAnsi = (str) => str.replace(/\x1b\[[0-9;]*m/g, '');
  const ajustarTexto = (str, ancho) => {
    const visible = limpiarAnsi(str);
    if (visible.length > ancho) {
      return visible.slice(0, Math.max(0, ancho - 1)) + '…';
    }
    return str + ' '.repeat(Math.max(0, ancho - visible.length));
  };

  const renderizarPM2 = () => {
    const lista = actualizarEstados();
    const memMap = obtenerMemoriaMap();
    if (seleccionado >= lista.length) seleccionado = Math.max(0, lista.length - 1);

    const cols = Math.max(85, process.stdout.columns || 110);
    const rows = Math.max(22, process.stdout.rows || 28);

    const leftWidth = 38;
    const rightWidth = cols - leftWidth - 3;
    const bodyHeight = rows - 6;
    const infoHeight = 6;
    const logHeight = Math.max(6, bodyHeight - infoHeight - 2);

    // Preparar líneas panel izquierdo (Lista de procesos)
    const leftLines = [];
    leftLines.push('\x1b[36m ID  Nombre          Estado    RAM\x1b[0m');
    leftLines.push('─'.repeat(leftWidth));

    if (lista.length === 0) {
      leftLines.push(' (Sin procesos)');
      leftLines.push(' Ejecutá "play"');
    } else {
      lista.forEach((p, idx) => {
        const isSel = idx === seleccionado;
        const ptr = isSel ? '\x1b[33m▶\x1b[0m' : ' ';
        const name = p.nombre.slice(0, 14).padEnd(14);
        const stColor = p.estado === 'online' ? '\x1b[32monline \x1b[0m' : '\x1b[31mstopped\x1b[0m';
        const ram = p.estado === 'online' ? (memMap[p.pid] || '0.0 MB') : '0 MB';
        leftLines.push(`${ptr}${String(idx).padEnd(2)} ${name} ${stColor} ${ram}`);
      });
    }

    // Preparar líneas panel derecho (Metadata + Logs en vivo)
    const rightLines = [];
    if (lista.length > 0) {
      const actual = lista[seleccionado];
      const stText = actual.estado === 'online' ? '\x1b[32monline\x1b[0m' : '\x1b[31mstopped\x1b[0m';
      const ramActual = actual.estado === 'online' ? (memMap[actual.pid] || 'Calculando...') : '0 MB';

      rightLines.push(`\x1b[35m App Name:\x1b[0m ${actual.nombre}   \x1b[35mPID:\x1b[0m ${actual.pid}   \x1b[35mEstado:\x1b[0m ${stText}`);
      rightLines.push(`\x1b[35m Memoria :\x1b[0m ${ramActual}   \x1b[35mIniciado:\x1b[0m ${actual.inicio}`);
      rightLines.push(`\x1b[35m Archivo :\x1b[0m ${actual.ruta}\\${actual.archivo}`);
      rightLines.push('─'.repeat(rightWidth));
      rightLines.push(`\x1b[36m [ LOGS EN VIVO: ${actual.nombre}.log ]\x1b[0m`);

      if (fs.existsSync(actual.logFile)) {
        const contenido = fs.readFileSync(actual.logFile, 'utf8');
        const rawLogs = contenido.replace(/\r/g, '').trim().split('\n');
        const ultimas = rawLogs.slice(-logHeight);
        if (ultimas.length === 1 && ultimas[0] === '') {
          rightLines.push(' (Esperando salida del servidor...)');
        } else {
          ultimas.forEach(l => rightLines.push(' ' + l));
        }
      } else {
        rightLines.push(' (Sin archivo de log todavía)');
      }
    } else {
      rightLines.push(' Seleccioná un proceso para ver sus detalles y logs.');
    }

    // Construir pantalla completa
    let screen = '\x1b[H'; // Cursor arriba a la izquierda sin parpadeo
    const titulo = ` PLAY ARCHIVED MONIT v1.0 `;
    screen += `┌${'─'.repeat(leftWidth)}┬${titulo}${'─'.repeat(Math.max(0, rightWidth - titulo.length))}┐\n`;

    for (let i = 0; i < bodyHeight; i++) {
      const lText = ajustarTexto(leftLines[i] || '', leftWidth);
      const rText = ajustarTexto(rightLines[i] || '', rightWidth);
      screen += `│${lText}│${rText}│\n`;
    }

    screen += `├${'─'.repeat(leftWidth)}┴${'─'.repeat(rightWidth)}┤\n`;

    let footerText = '';
    if (modoComando) {
      footerText = ` \x1b[33mCOMANDO (restart / stop / delete):\x1b[0m > ${textoComando}_`;
    } else {
      footerText = ` [↑/↓] Mover | [R] Restart | [S] Stop | [D] Delete | [Enter] Comando | [Q] Salir | Estado: ${mensajeEstado}`;
    }
    screen += `│${ajustarTexto(footerText, cols - 2)}│\n`;
    screen += `└${'─'.repeat(cols - 2)}┘`;

    process.stdout.write(screen);
  };

  console.clear();
  const intervalo = setInterval(() => {
    if (!modoComando) renderizarPM2();
  }, 1000);

  renderizarPM2();

  const ejecutarAccion = (accion, lista) => {
    const actual = lista[seleccionado];
    if (!actual) return;

    if (accion === 'stop') {
      try { process.kill(actual.pid); } catch (e) {}
      actual.estado = 'stopped';
      guardarDB(lista);
      mensajeEstado = `${actual.nombre} detenido`;
    } else if (accion === 'restart') {
      try { process.kill(actual.pid); } catch (e) {}
      mensajeEstado = `Reiniciando ${actual.nombre}...`;
      clearInterval(intervalo);
      if (process.stdin.isTTY) process.stdin.setRawMode(false);
      arrancarProceso(actual.ruta, actual.archivo, actual.nombre);
    } else if (accion === 'delete') {
      try { process.kill(actual.pid); } catch (e) {}
      const nueva = lista.filter((_, i) => i !== seleccionado);
      guardarDB(nueva);
      mensajeEstado = `${actual.nombre} eliminado`;
    } else {
      mensajeEstado = `Comando inválido: ${accion}`;
    }
  };

  process.stdin.on('keypress', (str, key) => {
    const lista = leerDB();

    if (key.ctrl && key.name === 'c') {
      clearInterval(intervalo);
      console.clear();
      process.exit();
    }

    if (modoComando) {
      if (key.name === 'return') {
        const cmd = textoComando.trim().toLowerCase();
        modoComando = false;
        textoComando = '';
        if (cmd) ejecutarAccion(cmd, lista);
        renderizarPM2();
      } else if (key.name === 'backspace') {
        textoComando = textoComando.slice(0, -1);
        renderizarPM2();
      } else if (key.name === 'escape') {
        modoComando = false;
        textoComando = '';
        renderizarPM2();
      } else if (str && !key.ctrl && !key.meta) {
        textoComando += str;
        renderizarPM2();
      }
      return;
    }

    if (key.name === 'up') {
      seleccionado = (seleccionado - 1 + lista.length) % Math.max(1, lista.length);
      renderizarPM2();
    } else if (key.name === 'down') {
      seleccionado = (seleccionado + 1) % Math.max(1, lista.length);
      renderizarPM2();
    } else if (key.name === 'return' && lista.length > 0) {
      modoComando = true;
      textoComando = '';
      renderizarPM2();
    } else if ((str === 'r' || str === 'R') && lista.length > 0) {
      ejecutarAccion('restart', lista);
      renderizarPM2();
    } else if ((str === 's' || str === 'S') && lista.length > 0) {
      ejecutarAccion('stop', lista);
      renderizarPM2();
    } else if ((str === 'd' || str === 'D') && lista.length > 0) {
      ejecutarAccion('delete', lista);
      renderizarPM2();
    } else if (str === 'q' || str === 'Q') {
      clearInterval(intervalo);
      console.clear();
      process.exit();
    }
  });

// ==========================================
// MODO ASISTENTE: play (Sin argumentos)
// ==========================================
} else {
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout
  });

  console.clear();
  console.log('┌──────────────────────────────────────────────────┐');
  console.log('│        ASISTENTE DE INICIO DE SERVIDOR           │');
  console.log('└──────────────────────────────────────────────────┘\n');

  rl.question('1. Ingresá la ruta de la carpeta del proyecto: ', (rutaInput) => {
    const rutaLimpia = rutaInput.trim().replace(/^"|"$/g, '');

    if (!fs.existsSync(rutaLimpia) || !fs.lstatSync(rutaLimpia).isDirectory()) {
      console.log('\n\x1b[31m[ERROR] La ruta no existe o no es una carpeta válida.\x1b[0m');
      rl.close();
      return;
    }
    console.log('\x1b[32m[OK] Ruta verificada.\x1b[0m\n');

    rl.question('2. Ingresá el nombre del archivo (ej: server.js, bot.py): ', (archivoInput) => {
      const archivoLimpio = archivoInput.trim();
      const rutaArchivo = path.join(rutaLimpia, archivoLimpio);

      if (!fs.existsSync(rutaArchivo) || !fs.lstatSync(rutaArchivo).isFile()) {
        console.log('\n\x1b[31m[ERROR] El archivo no existe dentro de esa carpeta.\x1b[0m');
        rl.close();
        return;
      }
      console.log('\x1b[32m[OK] Archivo encontrado.\x1b[0m\n');

      rl.question('3. Poné un nombre identificador para este proceso: ', (nombreInput) => {
        const alias = nombreInput.trim() || archivoLimpio;
        rl.close();
        arrancarProceso(rutaLimpia, archivoLimpio, alias);
      });
    });
  });
}