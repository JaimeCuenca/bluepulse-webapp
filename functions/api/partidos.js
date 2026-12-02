import { readJson, writeJson, isAuthed } from "../_lib/github.js";

// GET /api/partidos?temporada=26-27          -> devuelve el JSON completo de esa temporada
// POST /api/partidos { temporada, partido }  -> añade un partido (requiere sesión / contraseña)
export async function onRequestGet({ request, env }) {
  const url = new URL(request.url);
  const temporada = url.searchParams.get("temporada") || "26-27";
  const path = `partidos/temporada_${temporada}.json`;

  const entry = await readJson(env, path);
  if (!entry) {
    return new Response(JSON.stringify({ ok: true, temporada, partidos: [], notas_metodologicas: [] }), {
      headers: { "Content-Type": "application/json" },
    });
  }
  return new Response(JSON.stringify({ ok: true, ...entry.json }), {
    headers: { "Content-Type": "application/json" },
  });
}

export async function onRequestPost({ request, env }) {
  if (!isAuthed(request, env)) {
    return new Response(JSON.stringify({ ok: false, error: "No autenticado" }), {
      status: 401,
      headers: { "Content-Type": "application/json" },
    });
  }

  const body = await request.json().catch(() => null);
  if (!body || !body.temporada || !body.partido) {
    return new Response(JSON.stringify({ ok: false, error: "Faltan campos: temporada, partido" }), {
      status: 400,
      headers: { "Content-Type": "application/json" },
    });
  }

  const path = `partidos/temporada_${body.temporada}.json`;
  const existing = await readJson(env, path);

  const current = existing
    ? existing.json
    : { temporada: body.temporada, notas_metodologicas: [], partidos: [] };

  // Validación mínima del esquema de partido ("fecha" se añade a partir de
  // ahora para poder generar el entreno automático de abajo; los partidos
  // antiguos sin fecha, ya guardados, no se tocan ni se rompen con esto).
  const p = body.partido;
  const requiredFields = ["fecha", "competicion", "rival", "estimado", "minutos_jugados", "goles_encajados", "goles_detalle"];
  for (const field of requiredFields) {
    if (!(field in p)) {
      return new Response(JSON.stringify({ ok: false, error: `Falta el campo '${field}' en el partido` }), {
        status: 400,
        headers: { "Content-Type": "application/json" },
      });
    }
  }

  current.partidos.push(p);

  const result = await writeJson(
    env,
    path,
    current,
    `Añade partido vs ${p.rival} (${body.temporada})`,
    existing ? existing.sha : undefined
  );

  // Un partido es carga semanal real (aunque no se lleve el Garmin puesto
  // en portería), así que se refleja también como un entreno en
  // garmin/activities para que cuente en Entrenos y en el ACWR/riesgo de
  // lesión junto con el resto de fuentes. minutos_jugados×3 es la
  // aproximación acordada al tiempo real de partido (incluye paradas,
  // saques, tiempos muertos... que el crono de "minutos jugados" no cuenta).
  const actividad = {
    id: `partido-${Date.now()}`,
    fecha: p.fecha,
    tipo: "futsal",
    tipo_garmin: "futsal",
    manual: true,
    origen_partido: true,
    duracion_min: Math.round(p.minutos_jugados * 3),
    distancia_km: null,
    fc_media: null,
    calorias: null,
    rpe: p.rpe != null ? Number(p.rpe) : null,
    notas: `Partido vs ${p.rival} (${p.minutos_jugados} min jugados, ${body.temporada})`,
  };
  await writeJson(env, `garmin/activities/${p.fecha}_${actividad.id}.json`, actividad, `Entreno automático por partido vs ${p.rival} (${p.fecha})`);

  return new Response(JSON.stringify({ ok: true, commit: result.commit?.sha }), {
    headers: { "Content-Type": "application/json" },
  });
}
