"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useForm, useWatch } from "react-hook-form";
import { z } from "zod";
import { zodResolver } from "@hookform/resolvers/zod";
import { api } from "@/lib/api";

const diets = [["veg", "Vegetarian", "Plant-forward favourites"], ["eggetarian", "Eggetarian", "A little bit of both"], ["jain", "Jain", "Jain-friendly choices"], ["nonveg", "Non-vegetarian", "Everything on the table"]] as const;
const allergens = ["peanuts", "tree nuts", "dairy", "eggs", "gluten", "soy", "fish", "shellfish", "sesame", "mustard"];
const schema = z.object({ diet: z.enum(["", "veg", "eggetarian", "jain", "nonveg"]), city: z.string().trim().max(100), budget: z.string().refine(value => value === "" || (Number(value) >= 10 && Number(value) <= 100000), "Enter a budget from ₹10 to ₹100,000."), allergens: z.array(z.string()), address: z.string().trim().max(200), cuisines: z.string().max(300), spice: z.coerce.number().int().min(0).max(3) });
type Values = z.infer<typeof schema>;
type FormInput = z.input<typeof schema>;

export default function Onboarding() {
  const router = useRouter();
  const [error, setError] = useState("");
  const { register, control, setValue, handleSubmit, formState: { isSubmitting, errors } } = useForm<FormInput, unknown, Values>({ resolver: zodResolver(schema), defaultValues: { diet: "", city: "", budget: "300", allergens: [], address: "", cuisines: "", spice: 2 } });
  const diet = useWatch({ control, name: "diet" });
  const selectedAllergens = useWatch({ control, name: "allergens" });
  const toggleAllergen = (allergen: string) => setValue("allergens", selectedAllergens.includes(allergen) ? selectedAllergens.filter(item => item !== allergen) : [...selectedAllergens, allergen], { shouldDirty: true });
  const save = async (values: Values) => {
    setError("");
    try {
      await api("/api/users/profile", { method: "PATCH", body: JSON.stringify({ dietaryPreference: values.diet || undefined, city: values.city || undefined, defaultBudget: values.budget ? Math.round(Number(values.budget) * 100) : undefined, allergens: values.allergens, address: values.address || undefined, preferredCuisines: values.cuisines.split(",").map(value => value.trim()).filter(Boolean), spicePreference: values.spice }) });
      router.push("/");
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Could not save preferences."); }
  };

  return <div className="onboarding"><Link className="brand" href="/"><span className="brand-mark">t</span><span>twiggy<span className="brand-light">genie</span></span></Link><form className="onboarding-card" onSubmit={handleSubmit(save)} noValidate><div className="eyebrow">FIRST, A LITTLE ABOUT YOU</div><h1>Let’s find your<br/><em>kind of good.</em></h1><p>These details guide discovery. Restaurant and order safety checks still happen in the backend.</p><fieldset className="onboarding-group"><legend className="onboarding-label">HOW DO YOU LIKE TO EAT?</legend><div className="diet-grid">{diets.map(([value, title, description]) => <button type="button" className={`diet-choice ${diet === value ? "chosen" : ""}`} key={value} aria-pressed={diet === value} onClick={() => setValue("diet", diet === value ? "" : value, { shouldDirty: true })}><span className="diet-symbol" aria-hidden="true">{value === "veg" ? "◉" : value === "jain" ? "◎" : value === "eggetarian" ? "◌" : "✳"}</span><span><b>{title}</b><small>{description}</small></span>{diet === value && <i aria-hidden="true">✓</i>}</button>)}</div></fieldset><fieldset className="onboarding-group allergen-options"><legend className="onboarding-label">ALLERGENS TO AVOID</legend><div className="allergen-grid">{allergens.map(allergen => <label key={allergen}><input type="checkbox" checked={selectedAllergens.includes(allergen)} onChange={() => toggleAllergen(allergen)}/>{allergen}</label>)}</div></fieldset><div className="onboarding-fields"><label>Your city<input {...register("city")} placeholder="Your city" maxLength={100}/></label><label>Usual meal budget (₹)<input type="number" min="10" max="100000" {...register("budget")}/>{errors.budget && <small role="alert">{errors.budget.message}</small>}</label><label>Preferred cuisines<input {...register("cuisines")} placeholder="South Indian, Thai"/><small>Separate cuisine names with commas.</small></label><label>Spice preference<select {...register("spice")}><option value="0">No spice</option><option value="1">Mild</option><option value="2">Medium</option><option value="3">Hot</option></select></label><label className="span-all">Delivery address (optional)<input {...register("address")} placeholder="Flat, street, landmark" maxLength={200}/></label></div>{error && <div className="form-error" role="alert">{error}</div>}<div className="onboarding-actions"><button type="submit" className="button button-coral" disabled={isSubmitting}>{isSubmitting ? "Saving…" : "Save and explore →"}</button><button type="button" className="skip-button" disabled={isSubmitting} onClick={() => router.push("/")}>I’ll do this later</button></div><p className="onboarding-note">Your allergens use the backend-supported list. Change your details anytime in your profile.</p></form><div className="onboarding-foot">YOUR CRAVINGS. YOUR GENIE. YOUR RULES. <span>✦</span></div></div>;
}
