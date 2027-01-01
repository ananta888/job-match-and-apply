# Web

This project was generated using [Angular CLI](https://github.com/angular/angular-cli) version 22.1.3.

## Development server

To start a local development server, run:

```bash
npm run start
```

Once the server is running, open your browser and navigate to `http://localhost:4201/`. Port 4200 is deliberately left to other local applications. The application will automatically reload whenever you modify any of the source files.

## Code scaffolding

Angular CLI includes powerful code scaffolding tools. To generate a new component, run:

```bash
ng generate component component-name
```

For a complete list of available schematics (such as `components`, `directives`, or `pipes`), run:

```bash
ng generate --help
```

## Building

To build the project run:

```bash
ng build
```

This will compile your project and store the build artifacts in the `dist/` directory. By default, the production build optimizes your application for performance and speed.

The production build warns when the initial JavaScript and CSS exceed the 1 MB optimization target and fails above 2 MB. Use the raw `Initial total` in the build output to track this budget. Review shared startup code when Angular changes how it groups chunks.

## Running unit tests

To execute unit tests with the [Vitest](https://vitest.dev/) test runner, use the following command:

```bash
ng test
```

## Running end-to-end tests

The Agent Center has an offline Playwright suite. It intercepts every `/api/*` request with
synthetic fixtures, exercises controlled runs and stores visual-regression baselines without
candidate, credential, mail or local runtime data.

```bash
npm run e2e:install
npm run e2e
```

Use `npm run e2e:update` only after intentionally reviewing desktop, tablet and mobile changes.
Failure traces, screenshots and the local HTML report are ignored by Git.

## Additional Resources

For more information on using the Angular CLI, including detailed command references, visit the [Angular CLI Overview and Command Reference](https://angular.dev/tools/cli) page.
