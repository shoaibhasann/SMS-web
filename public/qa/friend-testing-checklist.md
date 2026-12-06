# SMS Web: testing checklist (bina technical knowledge ke)

Is checklist mein aapko app ko ek school ke asli logon ki tarah chalana hai: School Admin, Teacher, Principal, Accountant, Guardian (parent) aur Student. Har step mein likha hai kya karna hai aur kya hona chahiye. Agar kuch alag ho, wahi bug hai.

## Shuru karne se pehle

- App ka link, aur har role ka login (email aur password) Shoaib se lijiye. Ye sab demo accounts hain, asli school ka data nahi hai. Aap jo bhi save karenge wo sirf demo school mein jayega, isliye befikr hoke try kariye.
- Laptop pe Chrome use kariye. Phone wale steps alag section mein hain.
- Har role ke baad top right pe apne naam pe click karke **Sign out** kariye, phir agla role login kariye.
- Har step ke aage likhiye: **Theek** ya **Galat**. Galat ho to neeche "Bug kaise report karein" wala format bhariye.

## Bug kaise report karein

Har bug ke liye ye 5 cheezein bhejiye (WhatsApp pe bhi chalega):

1. **Role:** kaunse login se the (jaise Teacher)
2. **Page:** sidebar mein kaunsa page khula tha (jaise Fees)
3. **Kya kiya:** step by step, jaise "Record payment dabaya, amount 100 daala, Save dabaya"
4. **Kya hona chahiye tha** aur **kya hua**
5. **Screenshot** (Mac pe Cmd + Shift + 4, Windows pe Win + Shift + S)

Chhoti cheezein bhi likhiye: koi shabd samajh nahi aaya, button dhoondhna pada, koi cheez ajeeb lagi. Ye bhi utna hi kaam ka hai.

## Pehle se pata hai, bug nahi hai

- Library, Transport, Inventory, HR & Payroll, Staff leave aur Documents pages pe "could not be loaded" aata hai. In pages ke liye office staff ko authenticator app (MFA) lagana padta hai, demo accounts pe wo set nahi hai. Inhe skip kariye.

---

## 1. Login (5 minute)

| # | Kya karna hai | Kya hona chahiye | Theek / Galat |
|---|---|---|---|
| 1.1 | App ka link kholiye | "Welcome back" wala login page dikhe | |
| 1.2 | Galat password se School Admin login kariye | Error message dikhe ki login nahi hua, app khule nahi | |
| 1.3 | Sahi password se login kariye | Dashboard khule, upar aaj ki date dikhe | |
| 1.4 | "Forgot password?" pe click kariye (kuch submit mat kariye) | Password reset ka page khule | |

## 2. School Admin (20 minute)

| # | Kya karna hai | Kya hona chahiye | Theek / Galat |
|---|---|---|---|
| 2.1 | Dashboard dekhiye | "Needs attention" list mein pending kaam dikhen (jaise attendance baaki, overdue fees). Har row ke aage link ho | |
| 2.2 | "Needs attention" ki kisi row ka link dabaiye | Sahi page khule (attendance wali row se Attendance, fees wali se Fees) | |
| 2.3 | Sidebar mein **Students** kholiye | Ek class ke bachchon ki list turant dikhe | |
| 2.4 | Class ya Section badliye | List us class ke bachchon se badal jaye | |
| 2.5 | Kisi bachche ke aage **Edit details** dabaiye, phir bina save kiye band kariye (X ya Esc) | Dialog khule aur band ho, kuch na badle | |
| 2.6 | Sidebar mein **Fees** kholiye | Upar Collected today, Collected this month, Pending, Overdue dikhen. Neeche bachchon ki fee table ho | |
| 2.7 | Search box mein kisi bachche ka naam likhiye | Table mein sirf us bachche ki fees dikhen | |
| 2.8 | **Record payment** dabaiye, ek bachche ki pending fee chuniye, Cash, amount 100, aur save kariye | Payment save ho, receipt number mile, us fee ka balance 100 kam ho jaye | |
| 2.9 | Wahi payment dobara same details se try kariye | App aapko duplicate ke baare mein roke ya saaf bataye | |
| 2.10 | Tabs try kariye: Issue demands, Corrections, Fee structures | Har tab ka apna section khule, kuch toota hua na lage | |
| 2.11 | **Attendance** kholiye | "Today" tab mein har class ka progress dikhe (jaise "0 of 10 marked") | |
| 2.12 | **Notices** kholiye, "Write notice" tab mein ek notice likh ke publish kariye (Title: "Test notice", Audience: sab) | Notice "All notices" list mein dikhe | |
| 2.13 | Usi notice ko **Unpublish** kariye | Notice families ko dikhna band ho | |
| 2.14 | Top pe **Find a page** dabaiye, "fees" likhiye | Fees page ka link aaye aur click pe khule | |
| 2.15 | Sidebar ke group naam (People, Academics, Finance) pe click kariye | Group band aur khule. Page reload pe bhi wahi rahe | |

## 3. Teacher (15 minute)

| # | Kya karna hai | Kya hona chahiye | Theek / Galat |
|---|---|---|---|
| 3.1 | Teacher se login, dashboard dekhiye | Aaj ki classes aur kaam dikhen, Today / Attendance / Notices tabs hon | |
| 3.2 | **Attendance** kholiye | Class ke bachche dikhen, har ek ke aage Present, Absent, Late, Half Day, Leave buttons | |
| 3.3 | 2 bachchon ko Absent, baaki ko **Mark unmarked present**, phir **Save attendance** | Save ka message aaye, "Unmarked" badge hat jayein | |
| 3.4 | Page reload kariye | Wahi attendance dikhe jo save ki thi | |
| 3.5 | School Admin se login karke dashboard dekhiye | Us class ki attendance ab "Needs attention" mein na ho, Marked present/absent numbers badal gaye hon | |
| 3.6 | Teacher se **Homework** kholiye, **Add homework** se ek homework banaiye | Homework "Work history" mein dikhe | |
| 3.7 | **Marks entry** kholiye, ek assessment ke marks bhariye aur save kariye | Marks save hon, reload pe bhi dikhen | |
| 3.8 | Max marks se zyada marks daalne ki koshish kariye (jaise 50 mein se 60) | App roke ya error dikhaye | |

## 4. Result publish karna (10 minute)

Result families tak tab pahunchta hai jab Teacher bheje aur koi doosra (Admin ya Principal) check karke publish kare.

| # | Kya karna hai | Kya hona chahiye | Theek / Galat |
|---|---|---|---|
| 4.1 | Teacher se **Result publication** kholiye, poore marks wala assessment submit kariye | Request "My publication requests" mein pending dikhe | |
| 4.2 | Principal se login, **Result publication** kholiye | Wahi request review ke liye dikhe | |
| 4.3 | Reason likh ke publish kariye | Result published ho jaye | |
| 4.4 | Guardian se login, **Published results** kholiye | Bachche ka result, score aur Print button dikhe | |
| 4.5 | Print dabaiye | Print preview mein wahi naam, score aur date ho jo screen pe hai | |

## 5. Accountant (10 minute)

| # | Kya karna hai | Kya hona chahiye | Theek / Galat |
|---|---|---|---|
| 5.1 | Accountant se login, **Fees** kholiye | Fee table aur Record payment dikhe | |
| 5.2 | Step 2.8 wala payment dhoondhiye (Receipts) | Receipt dikhe, sahi amount aur date ke saath | |
| 5.3 | **Finance reports** kholiye, har tab dekhiye | Aaj aur is mahine ki collection mein step 2.8 ke 100 rupaye judein | |
| 5.4 | Students, Attendance jaise pages sidebar mein dhoondhiye | Accountant ko sirf finance wale pages dikhen | |

## 6. Guardian (parent) aur Student (15 minute)

| # | Kya karna hai | Kya hona chahiye | Theek / Galat |
|---|---|---|---|
| 6.1 | Guardian se login | Dashboard pe "Select child" mein 2 bachche hon | |
| 6.2 | Doosra bachcha chuniye | Naam, class aur saari details us bachche ki ho jayein | |
| 6.3 | School day, Attendance, Fees tabs dekhiye | Step 3.3 wali attendance aur step 2.8 wala payment sahi bachche pe dikhe | |
| 6.4 | **Receipts** kholiye | Paid receipts dikhen, amount saaf padha jaye | |
| 6.5 | **Notices** aur notification bell dekhiye | School ka notice dikhe. Step 2.13 wala unpublished notice na dikhe | |
| 6.6 | **Student leave** se ek leave request bhejiye | Request pending dikhe | |
| 6.7 | Student se login, dashboard, Homework, Published results dekhiye | Sirf apna data dikhe, kisi aur bachche ka nahi | |

## 7. Phone pe (10 minute)

Phone ke Chrome mein app ka link kholiye.

| # | Kya karna hai | Kya hona chahiye | Theek / Galat |
|---|---|---|---|
| 7.1 | Guardian se login | Sab kuch bina zoom kiye padha jaye, kuch screen se bahar na kate | |
| 7.2 | Menu kholiye aur Published results, Receipts pe jaiye | Menu aasani se khule aur band ho | |
| 7.3 | Teacher se login karke Attendance kholiye | Present/Absent buttons ungli se aasani se dab jayein | |
| 7.4 | School Admin ka dashboard aur Fees dekhiye | Table side mein scroll ho, page toote nahi | |

## Aakhir mein: aapki raay

Ye 4 sawal ke jawab apne shabdon mein likhiye:

1. Kaunsa kaam sabse mushkil laga ya kahan atke?
2. Koi shabd ya button jo samajh nahi aaya?
3. Kya kuch dhoondhne mein time laga? Kya?
4. Agar aap school ke office mein hote, kya ye app roz use karte? Kyun ya kyun nahi?
