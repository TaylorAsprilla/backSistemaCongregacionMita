/**
 * Sustituye `src/config/mailer` por un transporte falso. Debe importarse ANTES que cualquier módulo
 * que cargue el mailer real: este intenta conectar a SMTP al cargarse (`transporter.verify()`).
 */
const ruta = require.resolve("../../src/config/mailer");

require.cache[ruta] = {
  id: ruta,
  filename: ruta,
  loaded: true,
  exports: {
    transporter: {
      sendMail: async () => ({ accepted: [] }),
      verify: async () => true,
    },
  },
} as unknown as NodeModule;
