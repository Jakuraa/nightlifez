/** Set before the first paint, so a dark page never flashes white. */
export const lookScript = (side: "admin" | "organiser", first: "system" | "light" | "dark") => `try{var l=localStorage.getItem("nlz_look_${side}")||"${first}";if(l==="dark"||(l==="system"&&matchMedia("(prefers-color-scheme: dark)").matches))document.documentElement.dataset.nlz="dark"}catch(e){}`;
