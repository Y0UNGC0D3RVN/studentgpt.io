// Handles signed-in users on public pages:
// - On SignUp.html: redirects verified signed-in users straight to MainMenu.html.
// - On StartMenu.html: lets signed-in users stay on the landing page (e.g. when
//   clicking the logo from MainMenu) and turns the auth CTAs into "Open Workspace".
// @ts-ignore - URL module declarations are not included with TypeScript.
import { initializeApp, getApps, getApp } from "https://www.gstatic.com/firebasejs/11.0.2/firebase-app.js";
// @ts-ignore - URL module declarations are not included with TypeScript.
import {
    getAuth,
    onAuthStateChanged,
    setPersistence,
    browserLocalPersistence
} from "https://www.gstatic.com/firebasejs/11.0.2/firebase-auth.js";
import { firebaseConfig } from "./firebase-config.js";

const app = getApps().length ? getApp() : initializeApp(firebaseConfig);
const auth = getAuth(app);
const isStartMenu = /StartMenu\.html$/i.test(window.location.pathname);

setPersistence(auth, browserLocalPersistence)
    .catch((error) => console.warn("Auth persistence unavailable.", error))
    .finally(() => {
        onAuthStateChanged(auth, (user) => {
            if (!user || !user.emailVerified) return;

            if (!isStartMenu) {
                window.location.replace("./MainMenu.html");
                return;
            }

            // On StartMenu: keep the page accessible and show "Open Workspace"
            const navActions = document.querySelector(".nav-actions");
            if (navActions) {
                navActions.innerHTML =
                    '<a class="btn btn-primary" href="./MainMenu.html">Open Workspace →</a>';
            }

            document.querySelectorAll('a[href="./SignUp.html"], a[href="./Login.html"]').forEach((link) => {
                if (link.closest(".nav-actions")) return;
                if (link.getAttribute("href") === "./SignUp.html") {
                    link.setAttribute("href", "./MainMenu.html");
                    link.textContent = "Open Workspace →";
                } else {
                    link.style.display = "none";
                }
            });
        });
    });
