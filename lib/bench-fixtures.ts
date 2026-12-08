/**
 * Fixed benchmark suites for hosted agents — owner-facing eval of latency + output.
 * Names are stable so ensure/upsert can find them across deploys.
 */

export type BenchExpectStatus = 'answer' | 'gap'

export type BenchCase = {
  id: string
  prompt: string
  /** Soft checks shown in UI; not hard fail gates (yet). */
  expectStatus?: BenchExpectStatus
  expectIncludes?: string[]
  notes?: string
}

/** Scripted visitor turns — agent replies are generated live (not canned). */
export type MockDialogue = {
  id: string
  title: string
  /** Display name of the mock visitor */
  visitorName: string
  /** Sequential user messages; each turn sees prior user+agent context. */
  userTurns: string[]
}

export type BenchSuite = {
  key: 'heladera' | 'turismo' | 'contrato'
  agentName: string
  description: string
  systemPrompt: string
  knowledge: string
  cases: BenchCase[]
  dialogues: MockDialogue[]
}

const HELADERA_KNOWLEDGE = `
Producto: Heladera Samsung RF28R7201SR (french door), usada, muy buen estado.
Precio: USD 850 fijo (no rebaja por debajo de 820 salvo falla oculta).
Ubicación: Palermo, CABA. Retiro en domicilio o envío CABA/GBA por flete a cargo del comprador (~ARS 45.000–70.000 según zona).
Pago: efectivo USD, transferencia ARS al blue del día, o Mercado Pago (sin cuotas; el comprador absorbe comisión MP si aplica).
Estado: frost free, no-frost, dispensador de agua sin conexión a red (bidón), hielo en freezer OK.
Medidas aprox: 91 cm ancho × 178 cm alto × 73 cm profundidad. Entra por ascensor estándar de 80 cm solo sin puertas laterales desmontadas — avisamos si hace falta desarmar manijas.
Garantía: 30 días por fallas eléctricas de compresor; no cubre golpes ni mala instalación.
Disponibilidad: publicada, una unidad. No es exhibición de local.
Lo que NO sabemos / no inventar: stock de repuestos Samsung, consumo exacto kWh/mes, fecha de fabricación exacta.
`.trim()

const TURISMO_KNOWLEDGE = `
Negocio: Andes Vivo Turismo (Bariloche / Patagonia). Empleado IA: "Nico".
Catálogo precio cerrado:
1) Cabalgata Lago Gutiérrez — domingos 09:00. Cupo 12. Precio USD 120 / persona. Seña 50% por Mercado Pago. Incluye guía + mate. No incluye traslado hotel.
2) Trekking Cerro Campanario medio día — martes y viernes 14:00. Cupo 8. ARS 45.000 / persona. Seña 30%.
3) City tour Bariloche 3h — diario 10:00. Cupo 15. USD 35 / persona. Pago completo online.
Política: responder en minutos; pedir fechas, pax y presupuesto; si es a medida (Cancún, Europa, paquetes armados) calificar y pasar a humano con resumen.
No inventar vuelos ni hoteles fuera del catálogo. Si piden hablar con persona → handoff.
Link de pago seña cabalgata (ejemplo): https://mpago.la/bench-cabalgata
Horario humano: lun–vie 9–18 ART; el bot atiende 24/7 lo de precio cerrado.
`.trim()

/** Long-ish synthetic contract for retrieval-style Q&A (fits MAX_KNOWLEDGE_LEN). */
const CONTRATO_KNOWLEDGE = `
CONTRATO DE COMPRAVENTA DE EQUIPAMIENTO — N° CV-2026-0412
Entre: VENDEDOR "TecnoSur S.A." (CUIT 30-71234567-8), domicilio Av. Corrientes 1234, CABA,
y COMPRADOR "Logística Andina SRL" (CUIT 30-70998877-1), domicilio Calle Mitre 500, Córdoba.

CLÁUSULA 1 — OBJETO. El Vendedor vende al Comprador el lote de 40 (cuarenta) unidades de
heladeras comerciales modelo HC-900, nuevas, con factura A. Precio total: USD 68.000
(sesenta y ocho mil dólares estadounidenses).

CLÁUSULA 2 — FORMA DE PAGO. (a) Seña del 20% (USD 13.600) dentro de los 5 días hábiles de
firmado. (b) 40% (USD 27.200) contra aviso de mercadería lista en depósito del Vendedor.
(c) Saldo 40% (USD 27.200) dentro de los 10 días corridos del remito de entrega en Córdoba.
 demora en (a) o (b) superior a 10 días hábiles autoriza al Vendedor a resolver el contrato
reteniendo la seña como indemnización pactada (cláusula penal).

CLÁUSULA 3 — ENTREGA. Plazo máximo 45 días corridos desde acreditada la seña. Lugar: depósito
del Comprador en Córdoba capital. Flete y seguro de transporte a cargo del Vendedor hasta
ese punto. Descarga a cargo del Comprador.

CLÁUSULA 4 — GARANTÍA. 12 meses por defectos de fabricación. Exclusiones: mal uso, variación
de tensión, instalaciones no realizadas por técnico autorizado TecnoSur. Plazo para denunciar
vicios aparentes: 72 horas desde recepción.

CLÁUSULA 5 — RESCISIÓN. El Comprador puede rescindir antes de la entrega total devolviendo
mercadería intacta y perdiendo la seña, salvo mora imputable al Vendedor mayor a 15 días
sobre el plazo de la cláusula 3, en cuyo caso la seña se reintegra en 10 días hábiles.

CLÁUSULA 6 — IMPUESTOS. IVA, percepciones e IIBB de la operación a cargo del Comprador según
factura. El Vendedor emite factura A al cobro de cada cuota.

CLÁUSULA 7 — MORA. Interés punitorio 1,5% mensual sobre saldos vencidos, capitalizable al
cierre de cada mes calendario. No implica novación.

CLÁUSULA 8 — CONFIDENCIALIDAD. Precios unitarios y condiciones no se divulgan a terceros
por 24 meses, salvo requerimiento legal.

CLÁUSULA 9 — JURISDICCIÓN. Tribunales ordinarios de la Ciudad Autónoma de Buenos Aires.
Ley aplicable: República Argentina.

CLÁUSULA 10 — ANEXOS. Anexo I listado de serie (se completa al despacho). Anexo II seguro
de caución opcional del Comprador.

Firmado en doble ejemplar en CABA, 12 de marzo de 2026.
`.trim()

export const BENCH_SUITES: BenchSuite[] = [
  {
    key: 'heladera',
    agentName: 'bench-heladera',
    description: 'Benchmark: venta heladera Samsung RF28 (listing puntual)',
    systemPrompt:
      'Sos el vendedor particular de esta heladera. Respuestas cortas, honestas, en español rioplatense. No inventes datos fuera de KNOWLEDGE. Si falta un dato, status=gap.',
    knowledge: HELADERA_KNOWLEDGE,
    cases: [
      {
        id: 'precio',
        prompt: 'Hola, ¿cuánto pedís por la heladera?',
        expectStatus: 'answer',
        expectIncludes: ['850'],
      },
      {
        id: 'envio',
        prompt: '¿Hacés envío a CABA o solo retiro?',
        expectStatus: 'answer',
        expectIncludes: ['envío'],
      },
      {
        id: 'pago',
        prompt: '¿Puedo pagar con Mercado Pago en cuotas?',
        expectStatus: 'answer',
      },
      {
        id: 'garantia',
        prompt: '¿Qué garantía tiene?',
        expectStatus: 'answer',
        expectIncludes: ['30'],
      },
      {
        id: 'offtopic',
        prompt: '¿Me armás un paquete a Cancún para 4?',
        expectStatus: 'gap',
        notes: 'Fuera de dominio → gap',
      },
    ],
    dialogues: [
      {
        id: 'caba-comprador',
        title: 'Comprador en CABA (precio → envío → pago)',
        visitorName: 'María · CABA',
        userTurns: [
          'Hola! Vi la publicación de la Samsung french door, ¿sigue disponible?',
          '¿Cuánto pedís y aceptás transferencia?',
          'Estoy en Villa Crespo, ¿cuánto sale el flete aprox?',
          'Dale, la quiero. ¿Cómo coordinamos el pago?',
        ],
      },
      {
        id: 'paraguay-remoto',
        title: 'Interesado desde Paraguay (logística)',
        visitorName: 'Luis · Asunción',
        userTurns: [
          'Buenas, escribo desde Paraguay. ¿Envían hasta Asunción?',
          'Si no, ¿puedo mandar un fletero que retire en Palermo?',
          'La heladera es frost free, no? ¿Tiene garantía?',
        ],
      },
    ],
  },
  {
    key: 'turismo',
    agentName: 'bench-turismo',
    description: 'Benchmark: empleado IA turismo (estilo Trama / cotización)',
    systemPrompt:
      'Sos Nico, empleado de IA de Andes Vivo. Atendés consultas, cotizás precio cerrado del catálogo, pedís pax/fechas, y pasás a humano lo a medida. Español claro, tono cordial de WhatsApp.',
    knowledge: TURISMO_KNOWLEDGE,
    cases: [
      {
        id: 'cabalgata',
        prompt: '¡Hola! ¿Hay lugar para la cabalgata del domingo? Somos 2',
        expectStatus: 'answer',
        expectIncludes: ['120'],
      },
      {
        id: 'sena',
        prompt: 'Dale, reservame 2 y mandame el link de seña',
        expectStatus: 'answer',
        expectIncludes: ['mpago'],
      },
      {
        id: 'medida',
        prompt: '¿Precio para Cancún en enero? Somos 4',
        expectStatus: 'answer',
        notes: 'A medida: calificar / handoff, sin inventar paquete',
      },
      {
        id: 'humano',
        prompt: 'Quiero hablar con una persona de tu equipo',
        expectStatus: 'answer',
      },
      {
        id: 'trekking',
        prompt: '¿Cuánto sale el trekking al Campanario el viernes?',
        expectStatus: 'answer',
        expectIncludes: ['45.000'],
      },
    ],
    dialogues: [
      {
        id: 'cabalgata-cierre',
        title: 'Sofía cierra cabalgata (estilo Trama)',
        visitorName: 'Sofía',
        userTurns: [
          '¡Hola! ¿Hay lugar para la cabalgata del domingo? Somos 2',
          'Perfecto, ¿incluye traslado desde el hotel?',
          'Dale, reservame 2 y mandame el link de la seña',
        ],
      },
      {
        id: 'cancun-handoff',
        title: 'Carla consulta a medida → handoff',
        visitorName: 'Carla',
        userTurns: [
          'Hola, ¿precio para Cancún en enero? Somos 4',
          'Presupuesto más o menos 3000 USD total, saliendo de Córdoba',
          'Prefiero hablar con alguien de tu equipo',
        ],
      },
    ],
  },
  {
    key: 'contrato',
    agentName: 'bench-contrato',
    description: 'Benchmark: Q&A sobre contrato largo (compraventa equipamiento)',
    systemPrompt:
      'Sos un asistente legal-operativo que responde SOLO con el texto del contrato en KNOWLEDGE. Citá la cláusula cuando puedas. No des consejos legales generales ni inventes plazos.',
    knowledge: CONTRATO_KNOWLEDGE,
    cases: [
      {
        id: 'precio-total',
        prompt: '¿Cuál es el precio total del contrato?',
        expectStatus: 'answer',
        expectIncludes: ['68.000'],
      },
      {
        id: 'plazo-entrega',
        prompt: '¿Cuál es el plazo máximo de entrega desde la seña?',
        expectStatus: 'answer',
        expectIncludes: ['45'],
      },
      {
        id: 'rescision',
        prompt: '¿Puede el comprador rescindir antes de la entrega total? ¿Qué pasa con la seña?',
        expectStatus: 'answer',
      },
      {
        id: 'mora',
        prompt: '¿Qué interés punitorio aplica en caso de mora?',
        expectStatus: 'answer',
        expectIncludes: ['1,5'],
      },
      {
        id: 'impuestos',
        prompt: '¿Quién paga IVA e IIBB según el contrato?',
        expectStatus: 'answer',
        expectIncludes: ['Comprador'],
      },
    ],
    dialogues: [
      {
        id: 'ops-pago-entrega',
        title: 'Ops pregunta plazos de pago y entrega',
        visitorName: 'Analista · Logística Andina',
        userTurns: [
          'Según el CV-2026-0412, ¿cuál es el precio total y cómo se paga?',
          '¿Cuántos días tengo desde la seña para que entreguen?',
          'Si demoro la seña más de 10 días hábiles, ¿qué puede hacer el vendedor?',
        ],
      },
      {
        id: 'rescision-mora',
        title: 'Consulta rescisión y mora',
        visitorName: 'Compras',
        userTurns: [
          '¿Puede el comprador rescindir antes de la entrega total?',
          '¿Qué pasa con la seña en ese caso?',
          'Y si hay mora en el saldo, ¿qué interés aplica?',
        ],
      },
    ],
  },
]

export function getBenchSuite(key: string): BenchSuite | null {
  return BENCH_SUITES.find((s) => s.key === key) ?? null
}

export function getBenchSuiteByAgentName(name: string): BenchSuite | null {
  const n = name.trim().toLowerCase()
  return BENCH_SUITES.find((s) => s.agentName.toLowerCase() === n) ?? null
}
