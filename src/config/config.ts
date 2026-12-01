require("dotenv").config();

const config: any = {
  development: {
    database: {
      username: process.env.DB_USERNAME_DEV,
      password: process.env.DB_PASSWORD_DEV,
      database: process.env.DB_DATABASE_DEV,
      host: process.env.DB_HOST_DEV,
      port: process.env.DB_PORT_DEV || 3306,
      dialect: process.env.DB_DIALECT || "mysql",
      sinCongregacion: process.env.SIN_CONGREGACION || 1,
      sinCampo: process.env.SIN_CAMPO || 1,
    },
    email: {
      host: process.env.HOST_EMAIL_DEVELOPMENT,
      port: process.env.PORT_EMAIL_DEVELOPMENT,
      email: process.env.USER_EMAIL_DEVELOPMENT,
      password: process.env.PASS_EMAIL_DEVELOPMENT,
      from: process.env.FROM_EMAIL_DEVELOPMENT,
      service: process.env.SERVICE_EMAIL_DEVELOPMENT,
    },
    urlDeValidacion: "http://localhost:4200/#/validaremail",
    verificarLink: "http://localhost:4200/#/nueva-contrasena/",
    imagenEmail:
      "https://cmar.live/sistemacmi/assets/images/escudo-congregacion-mita.png",
    logoQR:
      "https://cmar.live/sistemacmi/assets/images/escudo-congregacion-mita.jpg",
    urlCmarLive: "https://cmar.live/",
    jwtSecretReset: process.env.JWT_SECRET_RESET,
    ipApi: process.env.IP_API,
    ip: "92.214.55.43",
    loginPorQr:
      process.env.LOGIN_POR_QR_DEV || "http://localhost:4200/#/login?ticket=",
    whiteList: [
      "http://localhost:4200",
      "http://localhost:5173",
      "http://localhost:5174",
    ],
  },
  docker: {
    database: {
      username: "congregacion_user",
      password: "congregacion_pass_2024",
      database: "congregacion_mita_local",
      host: process.env.NODE_ENV === "development" ? "localhost" : "db",
      port: process.env.NODE_ENV === "development" ? 3307 : 3306,
      dialect: "mysql",
      sinCongregacion: 1,
      sinCampo: 1,
    },
    email: {
      host: process.env.HOST_EMAIL_DEVELOPMENT || "smtp.gmail.com",
      port: process.env.PORT_EMAIL_DEVELOPMENT || 587,
      email: process.env.USER_EMAIL_DEVELOPMENT,
      password: process.env.PASS_EMAIL_DEVELOPMENT,
      from: process.env.FROM_EMAIL_DEVELOPMENT,
      service: process.env.SERVICE_EMAIL_DEVELOPMENT || "gmail",
    },
    urlDeValidacion: "http://localhost:4200/#/validaremail",
    verificarLink: "http://localhost:4200/#/nueva-contrasena/",
    imagenEmail:
      "https://cmar.live/sistemacmi/assets/images/escudo-congregacion-mita.png",
    logoQR:
      "https://cmar.live/sistemacmi/assets/images/escudo-congregacion-mita.jpg",
    urlCmarLive: "https://cmar.live/",
    jwtSecretReset: process.env.JWT_SECRET_RESET || "docker-dev-secret-2024",
    ipApi: "http://ip-api.com/json/",
    ip: "127.0.0.1",
    loginPorQr: "http://localhost:4200/#/login?ticket=",
    whiteList: [
      "http://localhost:4200",
      "http://localhost:3000",
      "http://localhost:8081",
    ],
  },
  qa: {
    database: {
      username: process.env.DB_USERNAME_QA,
      password: process.env.DB_PASSWORD_QA,
      database: process.env.DB_DATABASE_QA,
      host: process.env.DB_HOST,
      dialect: process.env.DB_DIALECT,
      sinCongregacion: process.env.SIN_CONGREGACION,
      sinCampo: process.env.SIN_CAMPO,
    },
    email: {
      host: process.env.HOST_EMAIL_PRODUCTION,
      port: process.env.PORT_EMAIL_PRODUCTION,
      email: process.env.USER_EMAIL_PRODUCTION,
      password: process.env.PASS_EMAIL_PRODUCTION,
      from: process.env.FROM_EMAIL_PRODUCTION,
      service: process.env.SERVICE_EMAIL_PRODUCTION,
    },
    urlDeValidacion: "https://qa.cmar.live/#/validaremail",
    verificarLink: "https://qa.cmar.live/#/nueva-contrasena/",
    imagenEmail:
      "https://cmar.live/sistemacmi/assets/images/escudo-congregacion-mita.png",
    logoQR:
      "https://cmar.live/sistemacmi/assets/images/escudo-congregacion-mita.jpg",
    urlCmarLive: "https://cmar.live/",
    jwtSecretReset: process.env.JWT_SECRET_RESET,
    ipApi: process.env.IP_API,
    loginPorQr: process.env.LOGIN_POR_QR_QA,
    whiteList: [
      "http://localhost:4200",
      "https://qa.cmar.live",
      "http://qa.cmar.live",
      "https://cmar.live",
      "http://cmar.live",
    ],
  },
  production: {
    database: {
      username: process.env.DB_USERNAME_PROD,
      password: process.env.DB_PASSWORD_PROD,
      database: process.env.DB_DATABASE_PROD,
      host: process.env.DB_HOST_PROD,
      dialect: process.env.DB_DIALECT,
      sinCongregacion: process.env.SIN_CONGREGACION,
      sinCampo: process.env.SIN_CAMPO,
    },
    email: {
      host: process.env.HOST_EMAIL_PRODUCTION,
      port: process.env.PORT_EMAIL_PRODUCTION,
      email: process.env.USER_EMAIL_PRODUCTION,
      password: process.env.PASS_EMAIL_PRODUCTION,
      from: process.env.FROM_EMAIL_PRODUCTION,
      service: process.env.SERVICE_EMAIL_PRODUCTION,
    },
    urlDeValidacion: "https://cmar.live/sistemacmi/#/validaremail",
    verificarLink: "https://cmar.live/sistemacmi/#/nueva-contrasena/",
    imagenEmail:
      "https://cmar.live/sistemacmi/assets/images/escudo-congregacion-mita.png",
    logoQR:
      "https://cmar.live/sistemacmi/assets/images/escudo-congregacion-mita.jpg",
    urlCmarLive: "https://cmar.live/",
    jwtSecretReset: process.env.JWT_SECRET_RESET,
    ipApi: process.env.IP_API,
    loginPorQr: process.env.LOGIN_POR_QR_PROD,
    // Producción no acepta orígenes locales: para probar en local se usa el entorno de QA.
    whiteList: [
      "https://cmar.live",
      "http://cmar.live",
      "http://www.cmar.live",
      "https://www.cmar.live",
      "https://taylorasprilla.dev/",
      "https://backend-diezmos-rd.onrender.com/",
      "https://aportesrd.com",
      "https://www.aportesrd.com",
    ],
  },
};

export default config;
