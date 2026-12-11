# Allmaps Viewer

https://viewer.allmaps.org

## Local development

From the repository root, install dependencies and build the packages Viewer uses.

```sh
pnpm install
pnpm exec turbo run build --filter='@allmaps/viewer^...'
```

For login and starred maps, configure and start the [local APIs](../../tools/apis/README.md).
The default PGlite setup includes test accounts and does not require OAuth credentials.

```sh
pnpm setup:env
pnpm dev:apis
```

Leave the APIs running. In a second terminal at the repository root, start Viewer.

```sh
pnpm --filter @allmaps/viewer run dev
```

Open [localhost:5500](http://localhost:5500). Example thumbnails use the separate
[Preview worker](../../workers/preview/README.md) on port 5514.

## License

GPL-3.0
