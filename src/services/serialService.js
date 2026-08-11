/**
 * serialService.js
 * ---------------------------------------------------------
 * Encapsula toda la comunicación serial con el Arduino.
 * No conoce nada sobre el ciclo de recoger y colocar: solo
 * sabe abrir el puerto, enviar líneas G-code y esperar la
 * respuesta de Marlin ("ok" / "error").
 *
 * Nota sobre fin de línea: Marlin acepta LF ("\n") o CRLF
 * ("\r\n") para recibir comandos, pero algunos adaptadores
 * USB-serial (CH340, clones) o configuraciones de firmware
 * son más estrictos y solo confirman el "ok" si el comando
 * llega terminado en CRLF. Por eso aquí se envía siempre
 * "\r\n" — es el terminador más compatible.
 * ---------------------------------------------------------
 */

const { SerialPort } = require('serialport');
const { ReadlineParser } = require('@serialport/parser-readline');
const configuracion = require('../config/configuracion');

const TIEMPO_MAXIMO_ESPERA_RESPUESTA_MS = 40000; // evita quedar colgado para siempre

let puertoSerial;
let lectorLineas;

function inicializarConexion() {
  return new Promise((resolve, reject) => {
    puertoSerial = new SerialPort({
      path: configuracion.puerto,
      baudRate: configuracion.baudRate,
    });

    // El delimiter '\n' funciona tanto si Marlin responde con LF
    // como con CRLF: el '\r' sobrante queda al final de la línea
    // y se elimina después con trim().
    lectorLineas = puertoSerial.pipe(new ReadlineParser({ delimiter: '\n' }));

    // Log crudo de todo lo que llega, útil para depurar qué
    // está contestando realmente la placa.
    lectorLineas.on('data', (linea) => {
      console.log(`[Marlin] ${linea.trim()}`);
    });

    puertoSerial.on('open', () => {
      console.log(`Conexión abierta en ${configuracion.puerto}`);
      // Marlin envía un banner de arranque (varias líneas "echo:...")
      // apenas se abre el puerto; conviene darle tiempo antes de
      // mandar el primer G-code.
      setTimeout(resolve, 2000);
    });

    puertoSerial.on('error', (error) => reject(error));
  });
}

/**
 * Envía una línea G-code y espera la respuesta "ok" de Marlin
 * antes de continuar (evita saturar el buffer del Arduino).
 *
 * @param {string} comando
 * @param {number|null} timeoutMs - Tiempo máximo de espera en ms.
 *   Usa `null` para desactivar el timeout (espera indefinida).
 *   Por defecto: TIEMPO_MAXIMO_ESPERA_RESPUESTA_MS.
 */
function enviarComando(comando, timeoutMs = TIEMPO_MAXIMO_ESPERA_RESPUESTA_MS) {
  return new Promise((resolve, reject) => {
    let finalizado = false;

    const limpiar = () => {
      finalizado = true;
      lectorLineas.removeListener('data', escuchaRespuesta);
      if (temporizador) clearTimeout(temporizador);
    };

    const escuchaRespuesta = (linea) => {
      const texto = linea.trim().toLowerCase();
      if (texto.startsWith('ok')) {
        limpiar();
        resolve(texto);
      } else if (texto.startsWith('error')) {
        limpiar();
        reject(new Error(`Marlin respondió error: ${texto}`));
      }
    };

    // Solo se crea el temporizador si timeoutMs no es null
    const temporizador = timeoutMs
      ? setTimeout(() => {
          if (finalizado) return;
          limpiar();
          reject(
            new Error(
              `Sin respuesta de Marlin tras ${timeoutMs}ms para: ${comando}`
            )
          );
        }, timeoutMs)
      : null;

    lectorLineas.on('data', escuchaRespuesta);

    console.log(`[Enviado] ${comando}`);
    puertoSerial.write(`${comando}\r\n`, (error) => {
      if (error) {
        limpiar();
        reject(error);
      }
    });
  });
}

function cerrarConexion() {
  if (puertoSerial && puertoSerial.isOpen) {
    puertoSerial.close();
  }
}

function esperar(milisegundos) {
  return new Promise((resolve) => setTimeout(resolve, milisegundos));
}

/**
 * Ejecuta un comando y captura todas las líneas recibidas entre el
 * envío y la respuesta "ok" (útil para comandos como M43, M119, M105
 * donde el dato relevante viene ANTES del "ok", no en el "ok" mismo).
 */
async function enviarComandoConCaptura(comando) {
  const lineasCapturadas = [];
  const capturar = (linea) => lineasCapturadas.push(linea.trim().toLowerCase());

  lectorLineas.on('data', capturar);
  try {
    await enviarComando(comando);
  } finally {
    lectorLineas.removeListener('data', capturar);
  }

  return lineasCapturadas.join('\n');
}

module.exports = {
  inicializarConexion,
  enviarComando,
  enviarComandoConCaptura, // <-- nuevo
  cerrarConexion,
  esperar,
};


async function enviarComandoConCaptura(comando) {
  const lineasCapturadas = [];
  const capturar = (linea) => lineasCapturadas.push(linea.trim().toLowerCase());

  lectorLineas.on('data', capturar);
  try {
    await enviarComando(comando);
  } finally {
    lectorLineas.removeListener('data', capturar);
  }

  return lineasCapturadas.join('\n');
}


module.exports = {
  inicializarConexion,
  enviarComando,
  enviarComandoConCaptura, // <-- confirma que esta línea esté presente
  cerrarConexion,
  esperar,
};
