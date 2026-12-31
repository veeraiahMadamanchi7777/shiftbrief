# ShiftBrief

Drop in two versions of a staff schedule and get a ready-to-copy message for each person whose shifts changed.

This is an early prototype. It has only been tested on made-up schedules. No real manager has tried it yet, so whether people want it is unproven.

[Watch the one-minute demo](demo/shiftbrief-demo.mp4)

## Use it

1. Download this folder and double-click `index.html`. There is nothing to install.
2. Choose the old schedule and the new one (CSV or XLSX). Files to try are in `samples/`.
3. Check the header row and the column choices for each file.
4. Press **Compare schedules**.
5. Sort out anyone under **Needs checking**, then read, edit and copy each message.

Your files stay on your computer. The page makes no network calls, stores nothing and sends nothing.

## What your schedule needs

- One row per shift, with employee ID, name, date, start and end. Role is optional.
- The ID and name on every row. Merged cells leave blanks, and the page will ask you to fill them in.
- Column names and order can differ between the two files.

Shifts that end after midnight work.

## When it stops and asks

It holds a message rather than guess when:

- a date or time cannot be read;
- `05/01/2026` could be 5 January or 1 May, and nothing in the file settles it;
- one ID has two names, or one person seems to have two IDs (`007` and `7`);
- a changed shift is longer than 16 hours, which often means am/pm is missing.

## Limits

- Calendar-style grids (one column per day), PDFs, photos and old `.xls` files do not work.
- Times without am/pm are read as 24-hour. If you write `1:00` for 1 pm, the message will be wrong. The page warns only when a whole file looks like this.
- `8.50` is read as 08:50, not half past eight.
- If one date proves the day/month order, that order is used for the whole file and a note says so. Check the note.
- Both files should cover the same dates. Otherwise shifts outside the shared period look added or removed. The page warns when the first or last dates differ by three days or more.
- A shift moved to another day shows as one removed and one added.
- XLSX formulas use the last saved result.
- Always read a message before you send it.

## Tests

With Node 22.2 or newer:

```bash
node --test
```

`SPEC.md` describes the exact behaviour. Claude wrote the spec and tests, Cursor's agent wrote most of the code, and Claude reviewed and corrected it.
