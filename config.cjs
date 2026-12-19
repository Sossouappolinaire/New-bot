module.exports = { CHAMP_ID:'2050671',API_HOSTS:['https://1xbet.cd/service-api','https://1xbet.com/service-api','https://ind.1xbet.com/service-api'],PROXIES:[],
  // Surveillance des canaux : appliqué automatiquement au premier démarrage (si rien n'est déjà enregistré dans le panneau).
  MONITOR:{
    TOKEN:'8131011456:AAGPWIFCfQoGuSlL-GcAw2s96rLbOn5I_c0',
    SOURCES:['-1003329818758'],
    DESTINATION:'-1003890928865',
    AUTO_START:true,
    // Annonce « soyez prêt » envoyée dans le canal d'envoi dès qu'une perte ou un R+3/R+4 arme la prochaine prédiction.
    // Elle est supprimée automatiquement quand la prédiction est envoyée. Variables : {duree} = écart maximal observé, {mises} = nombre de mises.
    MESSAGES:{
      STAKES:5,
      MIN_GAPS:3,
      ANNONCE:'⚠️ SOYEZ PRÊT !\nUne nouvelle prédiction arrive dans moins de {duree}.\n{conseil}',
      ANNONCE_SANS_DUREE:'⚠️ SOYEZ PRÊT !\nUne nouvelle prédiction arrive très bientôt.\n{conseil}',
      // {conseil} = une de ces phrases, différente à chaque annonce. Ajoutez-en autant que vous voulez.
      CONSEILS:[
        "💰 Gérez votre mise en tenant compte de votre banque : {mises} mises max.",
        "💰 Adaptez votre mise à votre banque, {mises} mises max.",
        "💰 Préparez votre banque : prévoyez {mises} mises max, pas une de plus.",
        "💰 Misez avec prudence : votre banque doit couvrir {mises} mises max.",
        "💰 Calculez votre mise de départ pour que votre banque tienne sur {mises} mises max.",
        "💰 Ne dépassez pas {mises} mises max et restez dans les limites de votre banque.",
        "💰 Votre banque d’abord : répartissez-la sur {mises} mises max.",
        "💰 Fixez votre mise selon votre banque, avec {mises} mises max au total.",
        "💰 Gardez la tête froide : {mises} mises max, selon votre banque.",
        "💰 Avant de miser, vérifiez que votre banque supporte {mises} mises max.",
        "💰 Une bonne gestion de banque : {mises} mises max, jamais plus.",
        "💰 Restez disciplinés : misez selon votre banque, {mises} mises max."
      ]
    }
  } };
