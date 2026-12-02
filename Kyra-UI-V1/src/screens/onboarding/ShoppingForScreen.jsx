const MALE_PICKS = "/welcome/looking-for-today/surpriseme/shopfor/malepicks";
const FEMALE_PICKS = "/welcome/looking-for-today/surpriseme/shopfor/femalepicks";
import OptionCard from "../../components/OptionCard.jsx";
import AppHeader from "../../components/AppHeader.jsx";
import { useState } from "react";
import { useNavigate,useLocation, useSearchParams  } from "react-router-dom";
import { WHAT_ARE_YOU_LOOKING_FOR } from "../../lib/onboardingRoutes.js";

export default function ShoppingForScreen() {
    const { state } = useLocation();
  const [params] = useSearchParams();
  const searchid = state?.id ?? params.get("category");
  console.log(searchid);
      const navigate = useNavigate();
         const handleNavigationforMen = (route) => {
    navigate(`${MALE_PICKS}?category=${encodeURIComponent(searchid)}`, {
      state: { route },
    });
  }; 
    const handleNavigationforWomen = (route) => {
    navigate(`${FEMALE_PICKS}?category=${encodeURIComponent(searchid)}`, {
      state: { route },
    });
  }; 
    return(
     <div className="screen">
            <AppHeader />
            <div className="screen__content" style={{ gap: 300 }}> 
                <h1 className="title title--inset">Who are we shopping for?</h1>
                    <div className="button-row">
                      {/* Asked first now (after Continue); "What are you looking for?" comes next, with the gender.
                      <OptionCard label="Womenswear" width="w500" onClick={() =>handleNavigationforWomen(searchid)} />
                      <OptionCard label="Menswear" width="w500" onClick={() => handleNavigationforMen(searchid)} />
                      */}
                      <OptionCard label="Womenswear" width="w500" onClick={() => navigate(`${WHAT_ARE_YOU_LOOKING_FOR}?gender=female`, { state: { gender: "female" } })} />
                      <OptionCard label="Menswear" width="w500" onClick={() => navigate(`${WHAT_ARE_YOU_LOOKING_FOR}?gender=male`, { state: { gender: "male" } })} />
                    </div>
                  </div>
                  </div>
    )

}