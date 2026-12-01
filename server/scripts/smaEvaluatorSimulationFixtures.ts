import type { AdaptiveQuestionContract } from "../sma/adaptiveCoverageEvaluator";

export type SimulationVariant = "complete" | "partial" | "incorrect";

export type SimulationCase = {
  question: AdaptiveQuestionContract;
  responses: Record<SimulationVariant, string>;
};

/** Tres preguntas reales de referencia y tres niveles de respuesta por pregunta. */
export const simulationCases: SimulationCase[] = [
  {
    question: {
      id: "simulation-q3",
      prompt: "En una empresa de logística, el gerente de un almacén nota que sus equipos cumplen las metas pero muestran apatía y alta rotación. ¿Qué decisión debe tomar para mejorar el clima laboral y cómo explicaría el efecto de su historia en el equipo?",
      coverageItemIds: ["story-practica", "story-resultado-autenticidad"],
      coverageBridgeIds: ["story-practica-a-resultado"],
      scenarioKey: "logistica-clima-laboral",
      format: "open",
      requiresJustification: true,
      criteria: [
        {
          id: "q3-decision",
          label: "Decisión aplicada",
          description: "Propone convertir una experiencia real en un relato practicado.",
          weight: 0.5,
          coverageItemIds: ["story-practica"]
        },
        {
          id: "q3-effect",
          label: "Efecto observable",
          description: "Relaciona el relato con un resultado concreto en el equipo.",
          weight: 0.5,
          coverageItemIds: ["story-resultado-autenticidad"],
          coverageBridgeIds: ["story-practica-a-resultado"]
        }
      ]
    },
    responses: {
      complete: "Contaría una experiencia real de un trabajador para mostrar cómo la falta de reconocimiento afecta al equipo y practicaría ese relato antes de presentarlo. Esperaría más identificación y motivación, y comprobaría si disminuyen la apatía y la rotación.",
      partial: "Hablaría con el equipo y contaría una historia para motivarlo, pero no explicaría qué resultado concreto mediría después.",
      incorrect: "Aumentaría las metas individuales y enviaría un correo con los porcentajes de productividad para que el equipo trabaje más."
    }
  },
  {
    question: {
      id: "simulation-q4",
      prompt: "Una fundadora de una fintech debe presentar su proyecto a un comité de inversión, pero su exposición está llena de gráficos y métricas de crecimiento. ¿Qué decisión tomaría para su presentación final y qué resultado observable esperaría en la reacción del comité?",
      coverageItemIds: ["story-datos-relato", "story-estructura-transformacion"],
      coverageBridgeIds: ["story-datos-a-historia"],
      scenarioKey: "fintech-comite-inversion",
      format: "open",
      requiresJustification: true,
      criteria: [
        {
          id: "q4-decision",
          label: "Datos convertidos en relato",
          description: "Transforma las métricas en una historia comprensible.",
          weight: 0.5,
          coverageItemIds: ["story-datos-relato"],
          coverageBridgeIds: ["story-datos-a-historia"]
        },
        {
          id: "q4-effect",
          label: "Resultado de la presentación",
          description: "Describe una reacción observable del comité ante la historia.",
          weight: 0.5,
          coverageItemIds: ["story-estructura-transformacion"]
        }
      ]
    },
    responses: {
      complete: "Dejaría de presentar las métricas como una lista y las convertiría en la historia de una persona afectada, con un inicio, un problema y un cambio visible. Esperaría que el comité recuerde el problema, haga preguntas y muestre interés real en invertir.",
      partial: "Contaría la historia de una persona para que el comité se interese, aunque no explicaría cómo se convertirían los datos ni qué reacción concreta esperaría.",
      incorrect: "Presentaría más gráficos, añadiría cifras de crecimiento y pediría al comité que vote al final sin cambiar la exposición."
    }
  },
  {
    question: {
      id: "simulation-q5",
      prompt: "Una startup educativa tiene buenos contenidos, pero los niños abandonan la plataforma después de unos minutos porque los ejercicios aparecen como una lista sin emoción. ¿Qué decisión tomaría la líder y qué resultado observable demostraría que el rediseño funciona?",
      coverageItemIds: [
        "story-datos-relato",
        "story-estructura-transformacion",
        "story-promesa-experiencia",
        "story-practica",
        "story-resultado-autenticidad"
      ],
      coverageBridgeIds: [
        "story-datos-a-historia",
        "story-promesa-a-experiencia",
        "story-practica-a-resultado"
      ],
      scenarioKey: "plataforma-educativa-abandono",
      format: "open",
      requiresJustification: true,
      criteria: [
        {
          id: "q5-story",
          label: "Historia y transformación",
          description: "Convierte la lista de tareas en un relato con protagonista, reto y cambio.",
          weight: 0.34,
          coverageItemIds: ["story-datos-relato", "story-estructura-transformacion"],
          coverageBridgeIds: ["story-datos-a-historia"]
        },
        {
          id: "q5-experience",
          label: "Promesa y experiencia",
          description: "Relaciona la historia con una experiencia atractiva para el usuario.",
          weight: 0.33,
          coverageItemIds: ["story-promesa-experiencia"],
          coverageBridgeIds: ["story-promesa-a-experiencia"]
        },
        {
          id: "q5-result",
          label: "Práctica y resultado",
          description: "Propone practicar el relato y medir un resultado de adopción.",
          weight: 0.33,
          coverageItemIds: ["story-practica", "story-resultado-autenticidad"],
          coverageBridgeIds: ["story-practica-a-resultado"]
        }
      ]
    },
    responses: {
      complete: "Cambiaría la lista de tareas por un relato con un niño como protagonista, un reto y una transformación visible, y haría que la experiencia cumpla una promesa clara de aprendizaje. Practicaría la presentación y mediría si aumenta el tiempo de uso y disminuye el abandono.",
      partial: "Haría la plataforma más entretenida y mediría si los niños la usan durante más tiempo, pero no cambiaría la lista de tareas por una historia con protagonista, emoción y transformación.",
      incorrect: "Añadiría más tareas, notificaciones y recordatorios para que los niños permanezcan más tiempo en la plataforma, sin cambiar la forma de presentar los ejercicios."
    }
  }
];
