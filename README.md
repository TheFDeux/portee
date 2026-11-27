# Portée

Les restaurants de Paris accessibles en X minutes, à pied, à vélo, en métro ou en voiture.
Filtres par prix et type de cuisine, liste de favoris avec notes et commentaires.

Site statique, aucune clé API : déployable tel quel sur GitHub Pages.

## Sources
- Restaurants : OpenStreetMap (Overpass), pré-téléchargés dans `data/restaurants.json`. Rafraîchis chaque mois par `.github/workflows/refresh-data.yml`, ou à la main : `node scripts/fetch-data.mjs`.
- Zones de trajet (isochrones) : serveur public Valhalla de FOSSGIS, appelé en direct.
- Recherche d'adresse : Photon (komoot). Fond de carte : OpenStreetMap.

## Limites connues
- Prix : OSM ne publie pas de prix, la gamme €/€€/€€€ est estimée (type d'établissement et cuisine).
- Métro : pas de réseau de transport sur Valhalla, le temps est estimé (8 min de marche et d'attente, puis ~24 km/h).
- Voiture : sans trafic.
- Favoris et notes : stockés dans le navigateur (localStorage), propres à chaque appareil.

## En local
```
python -m http.server 8765
node test.mjs
```
