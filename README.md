# Work travel

A phone app for planning work trips: trips, travel options, daily hours and notes, and a service report to review.

- Static files, served by GitHub Pages. No build step.
- Fonts in `fonts` are Montserrat and Cormorant Garamond, under the SIL Open Font License.
- Data lives in Supabase and is never stored in this repository. The publishable key in `app.js` is meant to be public. Database rules let in only a signed-in account on the owner list.
- Database setup is in `supabase/migrations`.
- `supabase/functions/app-hook` sends phone notifications and starts Claude's check. Only the database can call it, and its keys are kept in the database and the function's settings.
- `supabase/functions/work-pc` is the go-between for a computer that can reach the company server. That computer connects outward only: it creates a report when one was confirmed in the app, and copies new photos to its folders by itself. It deletes nothing, and a photo removed from its second folder only returns when asked for in the app. Its key is made on that computer; the database keeps only a hash. The program that runs there is `work-pc/job.py`; `work-pc/test_job.py` tests it against a pretend server.
