# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

Egon.io is a browser-based Domain Story Modeler — a single-page Angular 20 application built on the diagram-js modeling framework. It allows collaborative modeling of Domain Stories with actors, work objects, activities, and annotations. Licensed under GPLv3.0, developed by WPS - Workplace Solutions GmbH.

## Commands

```bash
npm ci                    # Install dependencies (use instead of npm install)
npm run start             # Dev server at http://localhost:4200
npm run test              # Run unit tests (Karma + Jasmine + ChromeHeadless)
npm run format            # Format code with Prettier
npm run format:check      # Check formatting without modifying
npm run archlint          # Verify architecture layer rules
npm run build             # Development build → dist_build/egon
npm run build-prod        # Production build
npm run zip               # Package dist_build/ → dist/ zip artifact
```

Pre-commit checklist: `npm run test`, `npm run format`, `npm run archlint`.

## Architecture

### Layered Architecture (enforced by ts-archlint)

Dependencies flow top-to-bottom only. The layers, in order:

1. **Startup** (`src/app/app.module.ts`, `app.component.ts`) — bootstrap, DI wiring, initializers
2. **Workbench** (`src/app/workbench/`) — UI shell (header, settings)
3. **Tools** (`src/app/tools/`) — feature modules: modeler, import, export, autosave, icon-set-config, label-dictionary, title, replay, unsavedChangesReminder
4. **Domain** (`src/app/domain/`) — entities, core services, domain presentation
5. **Utils** (`src/app/utils/`) — shared utilities

Within each module, technical layers also flow top-to-bottom: `presentation/` → `directive/` → `services/` → `domain/` → `entities/`.

Run `npm run archlint` to verify. Config in `.archlint/layers.json` and `.archlint/technical_layers.json`.

### Key Architectural Patterns

**Custom bootstrap:** `AppModule` implements `DoBootstrap` and manually creates `<app-root>` in `ngDoBootstrap`. Don't switch to standard bootstrap.

**App initializers for diagram-js:** `provideAppInitializer` calls `initializePalette`, `initializeRenderer`, `initializeLabelEditingProvider`, `initializeContextPadProvider`, etc. New modeler features should follow this `initializeX` pattern.

**Forced side-effect injection:** `AppModule` constructor injects `AutosaveService` to trigger its initialization. The German comment warns not to remove it — preserve such injections when refactoring.

**Service aliasing via DI:** e.g., `{ provide: IconSetChangedService, useExisting: ImportDomainStoryService }` in `AppModule`. Respect these aliases when changing service types.

**Reactive state:** Services use RxJS `BehaviorSubject` for state management.

### diagram-js Integration

Located in `src/app/tools/modeler/diagram-js/`. Custom features include renderer, palette, context pad, labeling, numbering, and copy/paste. These use the diagram-js lifecycle — modifications to DOM/rendering must respect it.

Element types: `domainStory:actor`, `domainStory:workObject`, `domainStory:activity`, `domainStory:connection`, `domainStory:group`, `domainStory:textAnnotation`.

Coordinate system: origin (0,0) at top-left, positive X right, positive Y down.

### Build Quirks

- Custom webpack via `@angular-builders/custom-webpack` with `polyfill-webpack.config.js` (Node.js polyfills for diagram-js deps)
- CommonJS deps must be listed in `angular.json` under `allowedCommonJsDependencies`
- Build output is `dist_build/egon`, NOT `dist/` directly — `npm run zip` creates the final zip in `dist/`

### Testing

- Karma + Jasmine with ChromeHeadless, custom webpack config applied to tests
- `ng-mocks` available for shallow/mock patterns — follow existing `*.spec.ts` patterns
- Tests located alongside source files as `*.spec.ts`

### Style and Conventions

- SCSS for styling; global styles in `src/styles.scss`
- Angular Material imports centralized in `MaterialModule` (`src/app/material.module.ts`)
- Absolute imports preferred (e.g., `src/app/...`)
- All data stored client-side in localStorage (no backend)
