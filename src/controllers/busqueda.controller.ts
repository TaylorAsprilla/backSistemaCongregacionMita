import { Request, Response } from "express";
import { Op } from "sequelize";
import Usuario from "../models/usuario.model";

export const getTodo = async (req: Request, res: Response) => {
  try {
    const busqueda = req.params.busqueda;

    const resultadoUsuario = await Usuario.findAll({
      where: {
        [Op.or]: [
          {
            numeroCelular: { [Op.substring]: busqueda },
          },
          { email: { [Op.substring]: busqueda } },
        ],
      },
    });

    res.json({
      ok: true,
      msg: "Busqueda",
      resultadoUsuario,
    });
  } catch (error) {
    console.error("Error en la búsqueda:", (error as Error)?.message);
    return res.status(500).json({ ok: false, msg: "Hable con el administrador" });
  }
};
