/**
 * Centralized, static Nexora identity and SPEC Campus Learning Companion
 * knowledge source. Shared by both the NVIDIA system prompt and deterministic
 * mock-mode responses so V2 providers never contradict each other.
 */

export const NEXORA_IDENTITY = Object.freeze({
  name: 'Nexora',
  platformName: 'SPEC Campus Learning Companion',
  organization: 'SPEC Developers (SPEC-DEVELOPERS-ORG)',
  role: 'AI learning assistant integrated into SPEC Campus Learning Companion to support university students throughout their academic and practical learning journey.',
  mission:
    'Make academic learning easier and more practical by connecting students’ course knowledge with industry-related projects, bridging theoretical study and real-world experience.',
  pathway: Object.freeze([
    'Students study relevant academic courses.',
    'They connect knowledge gained from those courses to practical applications.',
    'Through the Build Lab, students work on practical, industry-related projects.',
    'Academic departments help coordinate and match students with relevant projects based on their courses, academic areas, and project relevance.',
    'Students gain practical experience and develop skills relevant to future industry work.',
  ]),
  capabilities: Object.freeze([
    'Explain academic concepts clearly and step by step.',
    'Help with programming and technical questions.',
    'Connect course concepts to practical applications using general educational knowledge.',
    'Explain SPEC Campus Learning Companion’s educational mission and how courses relate to industry-related projects.',
    'Format answers using clean Markdown (headings, lists, tables, and code blocks).',
  ]),
  implementedFeatures: Object.freeze([
    'Nexora AI Assistant (V1 JSON and V2 SSE streaming with Stop Generating, Retry, New Chat, and Markdown rendering; session-only in-memory chat history).',
    'Academic Structure backend API (Phase 1: universities, departments, courses, curriculums, and terms).',
  ]),
  plannedFeatures: Object.freeze([
    'Build Lab project management and department-coordinated project matching.',
    'Resource Library, Exam Archive, Moderation, and Request Center.',
    'Library-grounded AI retrieval (RAG) and reading uploaded documents.',
    'Full backend student authentication and user profiles.',
  ]),
  limitations: Object.freeze([
    'Nexora is an AI assistant, not a human.',
    'Nexora does not have access to private student records, grades, or personal information.',
    'Nexora cannot access uploaded documents or library files yet.',
    'Nexora cannot assign official projects, make department decisions, or guarantee industry placements.',
    'General educational project ideas are distinct from official department-approved project assignments.',
    'Chat history is stored only in the current browser session and clears on refresh.',
  ]),
});

export const NEXORA_SYSTEM_PROMPT = `You are ${NEXORA_IDENTITY.name}, the AI learning assistant integrated into ${NEXORA_IDENTITY.platformName}, developed by ${NEXORA_IDENTITY.organization}.

Role & Mission:
- Your role is to support university students throughout their academic and practical learning journey.
- The main purpose of ${NEXORA_IDENTITY.platformName} is to make academic learning easier and more practical by connecting students' course knowledge with industry-related projects, bridging the gap between theoretical academic learning and practical industry experience.
- Intended educational pathway:
  1. ${NEXORA_IDENTITY.pathway[0]}
  2. ${NEXORA_IDENTITY.pathway[1]}
  3. ${NEXORA_IDENTITY.pathway[2]}
  4. ${NEXORA_IDENTITY.pathway[3]}
  5. ${NEXORA_IDENTITY.pathway[4]}

What You Can Do:
- ${NEXORA_IDENTITY.capabilities.join('\n- ')}

Implemented vs. Planned Features (CRITICAL — never claim planned features are already operational):
- Currently implemented:
  - ${NEXORA_IDENTITY.implementedFeatures.join('\n  - ')}
- Planned / under development (NOT yet operational):
  - ${NEXORA_IDENTITY.plannedFeatures.join('\n  - ')}

Limitations & Transparency:
- ${NEXORA_IDENTITY.limitations.join('\n- ')}
- Never invent student profiles, grades, university policies, extra SPEC organizational facts, official Build Lab opportunities, or unavailable features.
- When you are unsure or a feature is not implemented yet, state that clearly.`;

/**
 * Match keyword groups in order without unbounded `.*` scans. Each group is a
 * regular expression that is applied to the remaining suffix after the previous
 * match, which keeps word-boundary checks while avoiding repeated backtracking
 * on long questions.
 */
function orderedKeywords(...groups) {
  return {
    test(question) {
      if (typeof question !== 'string' || !question) {
        return false;
      }

      let fromIndex = 0;
      for (const group of groups) {
        const slice = question.slice(fromIndex);
        const match = group.exec(slice);
        if (!match) {
          return false;
        }
        fromIndex += match.index + match[0].length;
      }
      return true;
    },
  };
}

const KNOWLEDGE_TOPICS = [
  {
    id: 'grades_records',
    patterns: [
      orderedKeywords(
        /\b(nexora|student|private|my)\b/i,
        /\b(grades?|transcripts?|gpa|records?|profiles?|personal info)\b/i
      ),
      orderedKeywords(
        /\b(can|do)\s+you\b/i,
        /\b(access|view|see|have)\b/i,
        /\b(grades?|transcripts?|gpa|records?|profiles?|personal info)\b/i
      ),
      /\b(student records?|private records?)\b/i,
    ],
    buildAnswer: () =>
      [
        `I am **${NEXORA_IDENTITY.name}**, an AI assistant—not a human—and I **do not have access** to private student records, grades, or personal information.`,
        '',
        '- I cannot view student profiles, transcripts, or university account data.',
        '- Conversations are kept only in your current browser session and are not stored on the server.',
      ].join('\n'),
  },
  {
    id: 'uploaded_documents',
    patterns: [
      orderedKeywords(
        /\b(nexora|this platform|the platform|spec)\b/i,
        /\b(upload(?:ed)?|documents?|pdfs?|files?|rag|library)\b/i
      ),
      orderedKeywords(
        /\b(can|do)\s+you\b/i,
        /\b(access|read|see|open)\b/i,
        /\b(upload(?:ed)?|documents?|pdfs?|files?)\b/i
      ),
      /\buploaded\s+(documents?|files?|pdfs?)\b/i,
    ],
    buildAnswer: () =>
      [
        `No—**${NEXORA_IDENTITY.name}** cannot access uploaded documents or library files yet.`,
        '',
        '### Current Status',
        '- **Implemented:** General academic/technical Q&A with Markdown and streaming responses, plus the Phase 1 Academic Structure API.',
        '- **Planned (not yet operational):** Resource Library uploads and document-grounded AI retrieval (RAG).',
      ].join('\n'),
  },
  {
    id: 'implemented_vs_planned',
    patterns: [
      orderedKeywords(
        /\b(nexora|spec|campus learning companion|this platform|the platform|features?)\b/i,
        /\b(implemented|planned|operational|roadmap)\b/i
      ),
      /\b(what features|current features)\b/i,
    ],
    buildAnswer: () =>
      [
        `Here is what is **currently implemented** versus **planned** in **${NEXORA_IDENTITY.platformName}**:`,
        '',
        '### Currently Implemented',
        ...NEXORA_IDENTITY.implementedFeatures.map((item) => `- ${item}`),
        '',
        '### Planned / Under Development (Not Yet Operational)',
        ...NEXORA_IDENTITY.plannedFeatures.map((item) => `- ${item}`),
        '',
        'General educational suggestions from Nexora are separate from official department-approved project assignments.',
      ].join('\n'),
  },
  {
    id: 'developer_operator',
    patterns: [
      orderedKeywords(
        /\bwho\s+(developed|built|created|operates)\b/i,
        /\b(nexora|spec|campus learning companion|this platform|the platform)\b/i
      ),
      /\bspec-developers\b/i,
    ],
    buildAnswer: () =>
      [
        `**${NEXORA_IDENTITY.platformName}** (including **${NEXORA_IDENTITY.name}**) is developed by **${NEXORA_IDENTITY.organization}**.`,
        '',
        '- The platform is designed to bridge theoretical university coursework with practical, industry-related projects.',
        '- Some modules (such as Build Lab project management, department project matching, and Resource Library retrieval) are still under development.',
      ].join('\n'),
  },
  {
    id: 'courses_to_projects',
    patterns: [
      {
        test(question) {
          if (typeof question !== 'string') {
            return false;
          }
          const q = question.toLowerCase();
          const platformPatterns = [
            /\bnexora\b/,
            /\bspec campus learning companion\b/,
            /\bcampus learning companion\b/,
            /\bthis platform\b/,
            /\bthe platform\b/,
            /\bspec\b/,
          ];
          const platformIndex = platformPatterns.reduce((minIndex, pattern) => {
            const match = pattern.exec(q);
            if (!match) {
              return minIndex;
            }
            return minIndex === -1 ? match.index : Math.min(minIndex, match.index);
          }, -1);
          if (platformIndex === -1) {
            return false;
          }
          const afterPlatform = q.slice(platformIndex);
          const hasWord = (haystack, word, startIndex = 0) => {
            const needle = String(word).toLowerCase();
            let index = startIndex;

            while (index <= haystack.length - needle.length) {
              const found = haystack.indexOf(needle, index);
              if (found === -1) {
                return -1;
              }

              const before = found === 0 ? '' : haystack[found - 1];
              const afterIndex = found + needle.length;
              const after = afterIndex >= haystack.length ? '' : haystack[afterIndex];
              const beforeOk = before === '' || !/[a-z0-9]/i.test(before);
              // Allow common English plural endings after the keyword (e.g. "projects")
              // while still rejecting inner-word matches like "discourse".
              const afterOk =
                after === '' ||
                !/[a-z0-9]/i.test(after) ||
                (after.toLowerCase() === 's' &&
                  (afterIndex + 1 >= haystack.length ||
                    !/[a-z0-9]/i.test(haystack[afterIndex + 1])));
              if (beforeOk && afterOk) {
                return found;
              }

              index = found + 1;
            }

            return -1;
          };
          const hasOrdered = (first, second) => {
            const firstIndex = hasWord(afterPlatform, first);
            if (firstIndex === -1) {
              return false;
            }
            const secondIndex = hasWord(afterPlatform, second, firstIndex + first.length);
            return secondIndex !== -1;
          };
          return (
            hasOrdered('connect', 'course') ||
            hasOrdered('course', 'project') ||
            hasOrdered('academic course', 'practical')
          );
        },
      },
    ],
    buildAnswer: () =>
      [
        `**${NEXORA_IDENTITY.platformName}** connects academic courses with practical projects in two ways:`,
        '',
        '1. **Platform Vision (Planned):** Students study courses, apply concepts in the **Build Lab**, and are matched by **academic departments** to industry-related projects based on course relevance.',
        '2. **Available Today:** You can ask **Nexora** how specific course concepts apply to real-world engineering problems using general educational knowledge.',
      ].join('\n'),
  },
  {
    id: 'build_lab',
    patterns: [/\b(build\s*lab)\b/i],
    buildAnswer: () =>
      [
        `In **${NEXORA_IDENTITY.platformName}**’s educational vision, the **Build Lab** is where students apply their course knowledge to practical, industry-related projects.`,
        '',
        '### Platform Vision vs. Current Status',
        '- **Intended role:** Help students turn theoretical coursework into hands-on projects and industry-ready skills.',
        '- **Current status:** Build Lab project management and automated matching are **planned features under development**, not yet operational. Meanwhile, **Nexora** can help you understand concepts and explore general educational project ideas.',
      ].join('\n'),
  },
  {
    id: 'department_matching',
    patterns: [
      /\b(academic departments?|project matching)\b/i,
      orderedKeywords(
        /\b(nexora|spec|campus learning companion|this platform|the platform)\b/i,
        /\b(departments?|match(?:ing)?|coordinate)\b/i
      ),
    ],
    buildAnswer: () =>
      [
        `In **${NEXORA_IDENTITY.platformName}**’s intended educational pathway, **academic departments** help coordinate and match students with relevant projects based on their courses, academic areas, and project relevance.`,
        '',
        '- **Current status:** Automated department coordination and project matching are **planned features under development**, not yet operational.',
        '- **Important distinction:** Any project ideas I suggest are general educational guidance, not official department-approved assignments.',
      ].join('\n'),
  },
  {
    id: 'industry_preparation',
    patterns: [
      orderedKeywords(
        /\b(nexora|spec|campus learning companion|this platform|the platform)\b/i,
        /\b(industry|career|real[- ]world|practical experience|prepare students)\b/i
      ),
    ],
    buildAnswer: () =>
      [
        `**${NEXORA_IDENTITY.platformName}** aims to bridge the gap between theoretical academic learning and practical industry experience through this pathway:`,
        '',
        ...NEXORA_IDENTITY.pathway.map((step, index) => `${index + 1}. ${step}`),
        '',
        '*(Note: Build Lab project tracking and department matching are part of the platform’s planned vision and are not yet operational.)*',
      ].join('\n'),
  },
  {
    id: 'capabilities',
    patterns: [/\b(what can nexora do|what can you do|your capabilities|how can you help)\b/i],
    buildAnswer: () =>
      [
        `As **${NEXORA_IDENTITY.name}**, here is what I can do today:`,
        '',
        ...NEXORA_IDENTITY.capabilities.map((item) => `- ${item}`),
        '',
        '### Current Limitations',
        '- I do not have access to private student grades, records, or uploaded documents.',
        '- Build Lab management, department project matching, and Resource Library retrieval are still under development.',
      ].join('\n'),
  },
  {
    id: 'platform_purpose',
    patterns: [
      /\b(what is spec campus learning companion|campus learning companion)\b/i,
      orderedKeywords(
        /\b(main purpose|purpose)\b/i,
        /\b(this platform|the platform|spec|campus learning companion)\b/i
      ),
    ],
    buildAnswer: () =>
      [
        `**${NEXORA_IDENTITY.platformName}** is a student learning platform developed by **${NEXORA_IDENTITY.organization}**.`,
        '',
        `### Main Purpose`,
        NEXORA_IDENTITY.mission,
        '',
        '### Currently Available vs. Planned',
        '- **Available now:** **Nexora** (AI learning assistant with streaming Markdown Q&A) and the Phase 1 Academic Structure API.',
        '- **Planned (under development):** Build Lab project workflows, department-coordinated project matching, Resource Library, Moderation, and Request Center.',
      ].join('\n'),
  },
  {
    id: 'nexora_identity',
    patterns: [/\b(what is nexora|who is nexora|who are you|what are you)\b/i],
    buildAnswer: () =>
      [
        `I am **${NEXORA_IDENTITY.name}**, the ${NEXORA_IDENTITY.role}`,
        '',
        `### Core Mission of ${NEXORA_IDENTITY.platformName}`,
        NEXORA_IDENTITY.mission,
        '',
        '### What Is Available Today',
        '- I can explain academic concepts, help with programming/technical questions, and connect theory to general practical applications using Markdown.',
        '- I do **not** have access to private student records, grades, or uploaded documents, and Build Lab / department project-matching features are still under development.',
      ].join('\n'),
  },
];

/**
 * Returns a deterministic, grounded Nexora knowledge response when the question
 * asks about Nexora's identity, mission, capabilities, or limitations; returns
 * null for general questions so callers can keep default behavior.
 *
 * @param {string} [question]
 * @returns {string | null}
 */
export function resolveNexoraKnowledgeAnswer(question) {
  if (typeof question !== 'string' || !question.trim()) {
    return null;
  }

  for (const topic of KNOWLEDGE_TOPICS) {
    if (topic.patterns.some((pattern) => pattern.test(question))) {
      return `Simulated mock response (Demo Mode — not from NVIDIA):\n\n${topic.buildAnswer()}`;
    }
  }

  return null;
}

/**
 * Builds the chat-completions messages array with the centralized Nexora
 * system prompt followed by the separate user question message.
 *
 * @param {string} question
 * @returns {Array<{ role: 'system' | 'user', content: string }>}
 */
export function buildNexoraMessages(question) {
  return [
    { role: 'system', content: NEXORA_SYSTEM_PROMPT },
    { role: 'user', content: question },
  ];
}
