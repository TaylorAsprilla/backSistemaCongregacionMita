import { Request, Response } from "express";
import Usuario from "../models/usuario.model";
import Pais from "../models/pais.model";
import Congregacion from "../models/congregacion.model";
import Campo from "../models/campo.model";
import { CustomRequest } from "../middlewares/validar-jwt";
import { obtenerAmbitoCenso } from "../services/autorizacion/ambito";
import {
  contarCensoPorEstado,
  leerEstadoCenso,
  prepararListaCenso,
  seIndicoEstadoCenso,
} from "../services/censoEstado";

// Path /ayudante?idUsuario

export const getUsuariosRegistradosPorElUsuario = async (
  req: CustomRequest,
  res: Response
) => {
  try {
    // Cada ayudante ve lo que él registró. Solo el ámbito global puede consultar a otro.
    const ambito = await obtenerAmbitoCenso(req);
    const solicitado = Number(req.query.idUsuario);
    const idUsuario =
      ambito.global && Number.isInteger(solicitado) && solicitado > 0
        ? solicitado
        : ambito.usuarioId;
    const filtraPorEstado = seIndicoEstadoCenso(req.query.estado);
    const estadoCenso = leerEstadoCenso(req.query.estado);

    // Validar si idusuario es un número válido
    if (!idUsuario || isNaN(idUsuario)) {
      return res.status(400).json({
        ok: false,
        msg: "El número Mita no es válido.",
      });
    }

    // Obtener todos los usuarios asociados a esta congregación
    const { count, rows } = await Usuario.findAndCountAll({
      attributes: [
        "id",
        "primerNombre",
        "segundoNombre",
        "primerApellido",
        "segundoApellido",
        "apodo",
        "fechaNacimiento",
        "email",
        "numeroCelular",
        "direccion",
        "ciudadDireccion",
        "departamentoDireccion",
        "codigoPostalDireccion",
        "paisDireccion",
        "estado",
      ],
      include: [
        {
          model: Pais,
          as: "usuarioCongregacionPais",
          attributes: ["pais"],
          through: { attributes: [] },
        },
        {
          model: Congregacion,
          as: "usuarioCongregacionCongregacion",
          attributes: ["congregacion"],
          through: { attributes: [] },
        },
        {
          model: Campo,
          as: "usuarioCongregacionCampo",
          attributes: ["campo"],
          through: { attributes: [] },
        },
      ],
      where: {
        idUsuarioQueRegistra: idUsuario,
        // Sin `?estado=` se conserva el comportamiento anterior: todos los que registró.
        ...(filtraPorEstado ? { estado: estadoCenso } : {}),
      },
    });

    return res.json({
      ok: true,
      usuarios: filtraPorEstado ? await prepararListaCenso(rows, estadoCenso) : rows,
      totalUsuarios: count,
      ...(filtraPorEstado ? { estado: estadoCenso } : {}),
      resumen: await contarCensoPorEstado({ idUsuarioQueRegistra: idUsuario }),
      msg: `Usuarios registrados`,
    });
  } catch (error) {
    console.error("Error al obtener usuarios:", error);
    return res.status(500).json({
      ok: false,
      msg: "Error al obtener usuarios, por favor contacta al administrador",
      error,
    });
  }
};
