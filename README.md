# tinyvibes

A small start page that runs on your own machine: a page of modules in three columns, each module an SWA widget file in
`widgets/`.

![tinyvibes: search, weather, a note, news feeds, Flickr photos and a to-do list in three columns](docs/screenshot.jpg)

## Running it

With Node 22.22 or later:

```sh
npm install
npm start              # http://localhost:4747/
PORT=8080 npm start
npm test
npm run lint           # npm run format to fix its formatting part
```

A new page starts with Web Search, Weather, a Webnote, a few feeds, Flickr and a To Do List. "Add content", top left,
opens the panel: "Add my feed" takes a feed's address or an OPML file, and below it are the other modules. A module is
moved by its title bar (or with the arrow keys, its title focused). Its title bar shows, under the pointer, a refresh,
Edit and a close, which asks first; the arrow on its left collapses it. Its unread count follows its title, in red: a
click on it marks its items read. The page title, in green, is typed in place.

## The modules

`widgets/`, one file each, and pictures in `widgets/img/`:

| File                 | Module                                                                     |
| -------------------- | -------------------------------------------------------------------------- |
| `feed.swa.html`      | RSS Reader: a feed's headlines, unread ones bold. Added from "Add my feed" |
| `search.swa.html`    | Web Search: Google, Bing, DuckDuckGo and Ecosia as tabs                    |
| `weather.swa.html`   | Weather: an Open-Meteo forecast, with tinyvibes' icons (`img/weather/`)    |
| `webnote.swa.html`   | Webnote: a note with a title and a paper color                             |
| `flickr.swa.html`    | Flickr photos, from a feed or a tag                                        |
| `todolist.swa.html`  | To Do List: tasks renamed, dragged into order, struck through for a day    |
| `bookmarks.swa.html` | Bookmarks, by tag; a browser's bookmarks file imported                     |
| `digg.swa.html`      | Digg: today's digg.com stories, with their counts of diggs                 |
| `webcal.swa.html`    | Webcal: the upcoming events of an iCal calendar, or its week or month      |

Any other SWA or RWA file put in the folder is listed in the panel too, and a module reloads as its file is saved. A
file from elsewhere is added with "Open a widget file…", at the bottom of the panel: it is kept in the browser, listed
in the panel with an X, which removes it and its modules.

## How it works

`server/` listens on 127.0.0.1 only. It serves the page, the `widgets/` folder (watched, so the page hears when a file
changes) and the widget runtimes from the `@startside/swa` and `@startside/rwa` packages. It also fetches what modules
ask for (`/api/proxy`, and `/api/feed`, which reads RSS, Atom and JSON feeds), from public addresses only: a request to
this machine or the local network is refused.

`public/` is the page, plain ES modules with no build step. Each module runs in a sandboxed frame with an opaque origin,
so it can't read the page or another module; it asks the page for what it needs by messages, which `bridge.js` checks
and answers (its settings, what it stores, fetches through the server).

What tinyvibes keeps, in localStorage:

| Key                         | Value                                                                 |
| --------------------------- | --------------------------------------------------------------------- |
| `tinyvibes:page`            | `{ title, widgets: [{ id, source, column, collapsed }] }`             |
| `tinyvibes:file:<id>`       | a widget file opened from the panel, `{ name, text }`                 |
| `tinyvibes:widget:<id>`     | one module's `{ values, memory, read }`: settings, memory, items read |
| `tinyvibes:stored:<source>` | what a module file stores, shared by its copies                       |

A `source` is `file:<name>`, a file of the folder, or `local:<id>`, a file kept in the browser.

"Export", small and grey under the footer, saves all of it in a `tinyvibes-<date>.json` file, but not the modules'
memory, a cache they fill again. "Import…" reads such a file and, once asked, puts it in place of the page.

## Left out

Dark mode, column widths (three columns, fewer on a narrow screen), widget files dropped on the page (they are opened
from the panel), sound, accounts, an integrated feed reader (a headline opens in a new tab), a feed directory, mail
modules, and languages other than English.

## License

MIT, see [LICENSE](LICENSE). The weather forecast is Open-Meteo's data (CC BY 4.0), credited in the Weather module.
