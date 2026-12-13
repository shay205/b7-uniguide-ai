# UniGuide AI Technical Handoff

## Project objectives

This is Case Study B7 for COM 316: University Academic Registry & Curriculum Regulation NLP Advisor. The deliverable is a client-side NLP and backward-chaining expert system with a demonstrable A-Frame 3D advising environment.

## Assignment requirements

The implementation uses:

- A custom ES6+ NLP pipeline: normalization, tokenization, English and Kiswahili morphology, stop words, NER, TF-IDF/cosine intent scoring, chunks and dependency approximations
- 50 declarative production rules in `knowledge/kb.json`
- Certainty factors, backward chaining, conflict groups and policy gaps
- Separate NLP, inference, explanation and A-Frame modules
- Custom A-Frame components for the academic reasoning HUD
- Live chat and the 3D advisor panel both call the same `AcademicAdvisor`
- A query-driven 3D course prerequisite tree, separate from the NLP and inference engine

## File responsibilities

- `app.js`: UI state, navigation, chat, mock/live adapter
- `index.html`: application shell and A-Frame scene
- `style.css`: responsive interface
- `js/NLPEngine.js`: NLP pipeline
- `js/InferenceEngine.js`: backward chaining
- `js/AcademicAdvisor.js`: API orchestration
- `js/Explainability.js`: WHY/HOW and citations
- `js/BilingualAdvisor.js`: response localization
- `js/AFrameController.js`: A-Frame/Three.js course tree, node selection and chain highlighting
- `knowledge/*.json`: intents, courses, regulations and rules
- `tests/*.js`: NLP and expert-system suites
- `docs/*.md`: report, tests and usage documentation

## Completed

- 50 knowledge-base rules; validation is performed at engine construction
- English, Kiswahili and Sheng concept data plus edit-distance correction
- Course code, alias, mark, GPA, date, duration, semester and attempt NER
- Negation scope and cue facts
- Intent ranking and ambiguity reporting
- Recursive backward chaining and rule-chain traces
- Priority/specificity/certainty conflict resolution
- Missing-fact and undefined-policy handling
- WHY/HOW explanations
- Separate course prerequisite tree
- Live and mock application modes
- Browser test runner
- A locally vendored A-Frame 1.5 runtime
- Lazy scene initialization after the Academic Explorer becomes visible
- Interactive 3D prerequisite tree using A-Frame's bundled Three.js instance
- Course selection and advisor queries highlight prerequisite chains and eligibility statuses
- Fullscreen and reset controls for the Explorer
- 3D advisor panel wired to the existing advisor
- Live NLP/inference/WHY/HOW reasoning HUD

## Outstanding and verification items

- Replace every illustrative ILL-* rule and numeric threshold with verified handbook clauses
- Replace the 20-course sample catalogue with the official curriculum
- Confirm GPA scale and academic progression thresholds
- Confirm supplementary, special-exam and retake precedence and deadlines
- Confirm academic-leave, credit-transfer and registration procedures
- Verify Kenyan English, Kiswahili and Sheng examples against actual student usage
- Validate NER and intent behavior in a browser with the included test runner
- Continue visual review of course-node selection, query-driven prerequisite highlighting and fullscreen behavior

## 3D initialization diagnosis

The original controller attempted to inspect `scene.renderer` and configure rendering during startup even though the scene was inside a hidden view and could still be waiting for A-Frame's `loaded` event. That made scene readiness, WebGL context availability and viewport dimensions dependent on timing. The external A-Frame CDN script was also an avoidable startup dependency.

The fix is to:

- load `vendor/aframe.min.js` locally
- wait for A-Frame `loaded`
- wait until the scene has a measurable viewport
- verify a renderer/WebGL context before constructing the world
- initialize lazily when the Academic Explorer is opened
- retry initialization when that view becomes visible
- expose a real fallback only if readiness or WebGL remains unavailable

## Known limitations

- Dependency parsing is a heuristic, not a full grammar parser
- Relative dates are offsets rather than calendar-date arithmetic
- Direct catalogue prerequisites are checked; co-requisites and program-specific exceptions require more facts
- Live mode disables advisor decisions if a required knowledge file cannot load
- The 3D fallback remains available when WebGL/A-Frame is unavailable
- The sample scene and course relationships are demonstration data, not verified Karatina curriculum
- Final visual inspection requires a browser with WebGL support
- The 3D course tree is generated from the sample catalogue; its relationships are illustrative and not verified curriculum

## Testing

Start a static server:

```bash
cd /home/iann/mYprojecTs/b7-uniguide-ai
python3 -m http.server 4173 --bind 127.0.0.1
```

Open `http://127.0.0.1:4173/tests/test-runner.html`. Also test realistic questions through the chat in live mode.

## Verified application coverage

- Dashboard, AI Assistant, Course Prerequisites, Examination Regulations, Academic Progression, Academic Leave, Credit Transfer, 3D Academic Explorer and Settings are present and routed in `app.js`.
- Live NLP/advisor smoke coverage has been run for prerequisite, supplementary, special, progression, academic-leave, credit-transfer and unknown-query scenarios.
- All 50 rules remain available and pass knowledge-base construction validation.
- Procedural guidance routes now distinguish “how/what/requirements” questions from eligibility decisions.
- Browser verification confirmed the WebGL renderer, 20 course nodes, 21 prerequisite links, course-node selection, live prerequisite query highlighting and fullscreen entry/exit.
- Three.js reports an A-Frame `useLegacyLights` deprecation warning; it did not prevent rendering or interaction.

## Assignment compliance checklist

- PASS: client-side NLP pipeline
- PASS: 50 declarative production rules
- PASS: certainty factors and backward chaining
- PASS: explicit conflict resolution
- PASS: WHY/HOW explanation generation
- PASS: custom A-Frame components are registered
- PASS: live A-Frame result integration
- PASS: reasoning HUD populated from result data
- PASS: kiosk query handler submits to the actual advisor
- PASS: course prerequisite relationships are visualized in the 3D Academic Explorer
- PASS: browser-tested WebGL rendering, query highlighting and fullscreen controls

## Implementation priorities

1. Obtain and annotate authoritative handbook sources
2. Replace only JSON policy values and clause references
3. Expand course facts from the verified curriculum
4. Run the browser suites and add only scenarios that expose real bugs
5. Exercise the 3D HUD and prerequisite tree with realistic queries
