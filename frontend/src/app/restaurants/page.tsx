import { Suspense } from "react";
import { RestaurantBrowser } from "@/components/restaurant-browser";
export default function Restaurants(){return <Suspense fallback={<div className="loading-page">Loading restaurants…</div>}><RestaurantBrowser/></Suspense>}
