# PDF.js, as GNOT carries it

These files are Mozilla's PDF.js, taken unchanged from the published package
`pdfjs-dist` version 6.5.438 (its `legacy/build` folder and its `cmaps`
folder). The licence is Apache-2.0: see `LICENSE` in this folder.

GNOT uses it for one thing: reading the text of a PDF that a person adds to a
question in Use Gonka. It runs inside the app's window, on the person's own
computer (`renderer/filetext.js`). It is given the file's bytes and nothing
else, and the app's page may not fetch anything from the internet.

To check the two code files against the published package:

    pdf.min.mjs         sha256 522ad2c83bc8a0010e7f0cc60d0892b77c8d2bf2c9702dc12288311d94270f42
    pdf.worker.min.mjs  sha256 b4c8353ded0d88d2e2009574a29eb4e0c3ff7e942ecdf51ef5f71566a9667f31
