# Account and comments Firebase project

The site uses two Firebase projects:

- `VITE_FIREBASE_*` stays connected to the existing website and admin data.
- `VITE_ACCOUNT_FIREBASE_*` connects sign-in, profiles, comments, watchlists, and watch history to the new account project.

The working `.env.local` can contain both sets. The account project must have **Email/Password** enabled in Authentication; enable **Google** there too if you want Google sign-in. Add the deployed site domain to Authentication's authorized domains.

Deploy the account database rules and indexes from the repository root:

```powershell
firebase deploy --only firestore --config firebase.account.json --project "<account-project-id>"
```

Use the project ID that matches `VITE_ACCOUNT_FIREBASE_PROJECT_ID`. The existing `firebase.json` remains configured for the original website project and admin features.

Profile pictures are resized in the browser and stored in the account project's Firestore profile document, so Firebase Storage is not required.
