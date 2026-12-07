import * as React from 'react';

import Header from '../components/Header';
import UserAddressForm from '../components/UserAddressForm';




 





export default function DisplayCheckOut(props) {
 

   return(
   <div style={{background:'linear-gradient(180deg, #f8fafc 0%, #eef2f7 100%)',width:'100%',minHeight:'100vh'}}>
        <Header />
        <div>
       <UserAddressForm/>
       </div>
    </div>
   )
}
