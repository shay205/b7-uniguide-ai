# B7 UniGuide AI

UniGuide AI is a browser-based academic advising prototype for **COM 316: Artificial Intelligence and Expert Systems** (Case Study B7). It combines custom NLP, backward-chaining inference and an interactive A-Frame 3D course prerequisite tree.

> The supplied course data, thresholds and ILL-* clauses are illustrative, not verified Karatina University policy. Confirm decisions with the Academic Registry or current official handbook.

## Technologies

- HTML5, CSS and vanilla JavaScript ES modules
- Custom browser-native NLP; no cloud NLP or backend
- JSON declarative knowledge base
- Custom forward/backward facts and MYCIN-style certainty factors
- A-Frame 1.5 with its bundled Three.js instance for the interactive 3D prerequisite tree

## Architecture

```text
Question
  -> NLPEngine: normalize, tokenise, stem, NER, chunks, TF-IDF/intent
  -> AcademicAdvisor: merge NLP/profile/user facts
  -> InferenceEngine: backward chaining and conflict resolution
  -> Explainability: WHY/HOW, clauses and uncertainty
  -> app.js + AFrameController: chat UI and query-driven 3D prerequisite tree
```

Responsibilities:

- `js/NLPEngine.js` - language processing and entity/fact extraction
- `js/InferenceEngine.js` - backward chaining, certainty factors and conflicts
- `js/AcademicAdvisor.js` - public orchestration API
- `js/Explainability.js` - explanations and policy citations
- `js/AFrameController.js` - A-Frame scene, course nodes and prerequisite-chain highlighting
- `knowledge/kb.json` - 50 illustrative production rules
- `knowledge/regulations.json` - policy parameters and regulation text
- `knowledge/courses.json` - sample course catalogue
- `knowledge/intents.json` - intent, lexicon and morphology data

## Run

From the repository root:

```bash
python3 -m http.server 4173 --bind 127.0.0.1
```

Open `http://127.0.0.1:4173/`.

Live mode is the default. Mock mode is available under **Settings**. The live mode requires all JSON knowledge files to load successfully.

A-Frame is vendored in `vendor/aframe.min.js`, so 3D startup does not depend on the A-Frame CDN. The Academic Explorer initializes only when first opened, waits for the scene and canvas to become ready, and reports an honest fallback if WebGL is unavailable. The 3D tree uses A-Frame's bundled Three.js instance and does not create a second renderer.

## Test

Serve the project, then open:

- `http://127.0.0.1:4173/tests/test-runner.html`

The runner executes `tests/nlp-tests.js` and `tests/rules-tests.js`. JavaScript syntax can also be checked with:

```bash
node --check app.js
for f in js/*.js tests/*.js; do node --check "$f" || exit 1; done
```

## Main features

- English, Kiswahili and Sheng lexical variations
- Course codes, marks, GPA, attempts, dates and durations
- 50 backward-chaining rules and explicit conflict strategies
- Missing-fact, policy-gap and tie/ambiguity handling
- WHY/HOW explanations and an in-Explorer live advisor reasoning panel
- Separate course prerequisite tree in the academic interface
- Interactive 3D prerequisite tree built from the live course catalogue, with course labels, prerequisite links, click selection, drag rotation and zoom
- Query-driven highlighting for the target course, its prerequisite chain, completed units and missing prerequisites
- Fullscreen 3D Explorer with reset and return-to-dashboard controls
- 3D academic query panel uses the same live NLP and backward-chaining advisor as the chat
- Compact in-scene course/status/prerequisite summary; full WHY/HOW reasoning remains in the assistant

## Current status

- Implemented as a client-only demonstration
- The inference and NLP engines are complete and tested by the included suites
- University policy, course prerequisites and clauses remain unverified until replaced with official sources
- A genuinely unavailable WebGL context shows the explicitly labelled fallback; it does not falsely claim 3D is running
- The 3D view is an academic course relationship visualization, not a walkable campus or guided building tour
- Every navigation view exists and is wired to the shared interface
- Course data and regulations are demonstration data, not verified Karatina University curriculum or policy
- Browser validation confirmed the A-Frame renderer, 20 catalogue nodes, 21 prerequisite links, course-node selection, live prerequisite highlighting, and fullscreen entry/exit
- Browser emitted a Three.js deprecation warning for A-Frame's `useLegacyLights`; the scene still rendered and interacted correctly
