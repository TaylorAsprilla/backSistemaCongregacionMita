import axios from "axios";
import config from "../config/config";
import { ubicacionConCache } from "./cacheUbicacionIp";

const environment = config[process.env.NODE_ENV || "development"];
const ipApiBaseUrl = environment.ipApi;

export const obtenerUbicacionPorIP = (
  ipAddress: string,
  apiBaseUrl: string = ipApiBaseUrl
) => ubicacionConCache(`completa:${apiBaseUrl}:${ipAddress}`, () => consultarUbicacion(ipAddress, apiBaseUrl));

const consultarUbicacion = async (ipAddress: string, apiBaseUrl: string) => {
  try {
    // Con timeout: sin él, una respuesta colgada de ip-api dejaba el login esperando indefinidamente.
    const ipApiResponse = await axios.get(`${apiBaseUrl}/${ipAddress}`, { timeout: 2500 });

    if (ipApiResponse.data.status !== "success") {
      throw new Error(
        "La solicitud a la API no fue exitosa: " + ipApiResponse.data.message
      );
    }

    const location = {
      ip: ipApiResponse.data.query,
      status: ipApiResponse.data.status,
      continente: ipApiResponse.data.continent,
      continenteCode: ipApiResponse.data.continentCode,
      pais: ipApiResponse.data.country,
      paisCode: ipApiResponse.data.countryCode,
      region: ipApiResponse.data.region,
      regionName: ipApiResponse.data.regionName,
      ciudad: ipApiResponse.data.city,
      distrito: ipApiResponse.data.district,
      zip: ipApiResponse.data.zip,
      latitud: ipApiResponse.data.lat,
      longitud: ipApiResponse.data.lon,
      timezone: ipApiResponse.data.timezone,
      offset: ipApiResponse.data.offset,
      currency: ipApiResponse.data.currency,
      isp: ipApiResponse.data.isp,
      operador: ipApiResponse.data.org,
      as: ipApiResponse.data.as,
      mobile: ipApiResponse.data.mobile,
    };

    return location;
  } catch (error) {
    console.error(
      "Error al obtener la ubicación por IP: obtenerUbicacionPorIP",
      error
    );
    throw error;
  }
};
